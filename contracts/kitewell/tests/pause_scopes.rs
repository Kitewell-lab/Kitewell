//! Per-function pause scopes and ledger expiry (#731).
//!
//! Each builder-facing write checks its own scope plus the global ones.
//! Admins and pausers set scopes at once; a scope can be extended but never
//! shortened directly, and clearing one goes through the action queue.

use kitewell::{
    Error, Kitewell, KitewellClient, PauseState, PrivilegedAction, Role, SCOPE_ALL, SCOPE_REGISTER,
    SCOPE_RENAME, SCOPE_UNREGISTER,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env, String,
};

const DELAY: u32 = 720;

fn setup() -> (Env, KitewellClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let builder = Address::generate(&env);
    let id = env.register(Kitewell, (admin.clone(),));
    let client = KitewellClient::new(&env, &id);
    (env, client, admin, builder)
}

fn set_sequence(env: &Env, sequence: u32) {
    env.ledger().with_mut(|info| {
        info.sequence_number = sequence;
    });
}

fn name(env: &Env, value: &str) -> String {
    String::from_str(env, value)
}

/// Grant `role` through the queue and return the holder.
fn holder(env: &Env, client: &KitewellClient, admin: &Address, role: Role) -> Address {
    let address = Address::generate(env);
    let id = client.schedule(admin, &PrivilegedAction::GrantRole(address.clone(), role));
    set_sequence(env, env.ledger().sequence() + DELAY);
    client.execute(admin, &id);
    address
}

#[test]
fn register_scope_blocks_register_and_leaves_other_writes_open() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &name(&env, "cem"));
    client.set_pause(&admin, &SCOPE_REGISTER, &0);

    // The global flag is separate and stays clear.
    assert!(!client.paused());
    assert_eq!(
        client.try_register(&builder, &name(&env, "again")),
        Err(Ok(Error::Paused))
    );
    client.rename(&builder, &name(&env, "renamed"));
    client.unregister(&builder);
    assert_eq!(client.get_builder(&builder), None);
}

#[test]
fn rename_scope_blocks_only_rename() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &name(&env, "cem"));
    client.set_pause(&admin, &SCOPE_RENAME, &0);

    assert_eq!(
        client.try_rename(&builder, &name(&env, "nope")),
        Err(Ok(Error::Paused))
    );
    client.unregister(&builder);
    client.register(&builder, &name(&env, "back"));
}

#[test]
fn unregister_scope_blocks_only_unregister() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &name(&env, "cem"));
    client.set_pause(&admin, &SCOPE_UNREGISTER, &0);

    assert_eq!(client.try_unregister(&builder), Err(Ok(Error::Paused)));
    client.rename(&builder, &name(&env, "still"));
    client.register(&builder, &name(&env, "again"));
}

#[test]
fn global_scope_blocks_every_builder_write() {
    let (env, client, admin, builder) = setup();
    let other = Address::generate(&env);
    client.register(&builder, &name(&env, "cem"));
    client.register(&other, &name(&env, "other"));
    client.endorse(&builder, &other);
    client.set_pause(&admin, &SCOPE_ALL, &0);

    assert_eq!(
        client.try_register(&builder, &name(&env, "x")),
        Err(Ok(Error::Paused))
    );
    assert_eq!(
        client.try_rename(&builder, &name(&env, "x")),
        Err(Ok(Error::Paused))
    );
    assert_eq!(client.try_unregister(&builder), Err(Ok(Error::Paused)));
    assert_eq!(client.try_endorse(&other, &builder), Err(Ok(Error::Paused)));
    assert_eq!(
        client.try_revoke_endorsement(&builder, &other),
        Err(Ok(Error::Paused))
    );
}

#[test]
fn a_scope_expires_on_its_ledger_without_a_transaction() {
    let (env, client, admin, builder) = setup();
    set_sequence(&env, 100);
    client.set_pause(&admin, &SCOPE_REGISTER, &110);

    assert_eq!(
        client.pause_state(),
        PauseState {
            scopes: SCOPE_REGISTER,
            until_register: 110,
            until_rename: 0,
            until_unregister: 0,
            until_all: 0,
        }
    );
    set_sequence(&env, 109);
    assert_eq!(
        client.try_register(&builder, &name(&env, "early")),
        Err(Ok(Error::Paused))
    );
    set_sequence(&env, 110);
    client.register(&builder, &name(&env, "on time"));
    assert_eq!(client.pause_state().scopes, 0);
    assert_eq!(client.pause_state().until_register, 0);
}

#[test]
fn only_admin_and_pauser_may_set_or_clear_scopes() {
    let (env, client, admin, builder) = setup();
    let pauser = holder(&env, &client, &admin, Role::Pauser);
    let moderator = holder(&env, &client, &admin, Role::Moderator);

    for outsider in [&builder, &moderator] {
        assert_eq!(
            client.try_set_pause(outsider, &SCOPE_REGISTER, &0),
            Err(Ok(Error::NotAdmin))
        );
        assert_eq!(
            client.try_clear_pause(outsider, &SCOPE_REGISTER),
            Err(Ok(Error::NotAdmin))
        );
        assert_eq!(
            client.try_schedule(outsider, &PrivilegedAction::ClearPause(SCOPE_REGISTER)),
            Err(Ok(Error::NotAdmin))
        );
    }
    assert_eq!(client.pause_state().scopes, 0);

    client.set_pause(&pauser, &SCOPE_REGISTER, &0);
    client.set_pause(&admin, &SCOPE_RENAME, &0);
    assert_eq!(client.pause_state().scopes, SCOPE_REGISTER | SCOPE_RENAME);
}

#[test]
fn unknown_or_empty_scopes_and_past_expiries_are_rejected() {
    let (env, client, admin, _builder) = setup();
    set_sequence(&env, 100);

    for scopes in [0, 16, SCOPE_REGISTER | 32] {
        assert_eq!(
            client.try_set_pause(&admin, &scopes, &0),
            Err(Ok(Error::InvalidPauseScope))
        );
        assert_eq!(
            client.try_clear_pause(&admin, &scopes),
            Err(Ok(Error::InvalidPauseScope))
        );
    }
    for until in [1, 99, 100] {
        assert_eq!(
            client.try_set_pause(&admin, &SCOPE_REGISTER, &until),
            Err(Ok(Error::InvalidPauseExpiry))
        );
    }
    assert_eq!(client.pause_state().scopes, 0);
}

#[test]
fn an_active_scope_cannot_be_shortened_by_setting_it_again() {
    let (env, client, admin, builder) = setup();
    let pauser = holder(&env, &client, &admin, Role::Pauser);
    let now = env.ledger().sequence();

    // No expiry: any expiry would end the pause sooner.
    client.set_pause(&admin, &SCOPE_REGISTER, &0);
    for caller in [&pauser, &admin] {
        assert_eq!(
            client.try_set_pause(caller, &SCOPE_REGISTER, &(now + 1)),
            Err(Ok(Error::InvalidPauseExpiry))
        );
    }

    // A dated pause can move later or become open-ended, never earlier.
    client.set_pause(&admin, &SCOPE_RENAME, &(now + 500));
    assert_eq!(
        client.try_set_pause(&pauser, &SCOPE_RENAME, &(now + 499)),
        Err(Ok(Error::InvalidPauseExpiry))
    );
    // One bad scope rejects the whole call; nothing is written.
    assert_eq!(
        client.try_set_pause(&pauser, &(SCOPE_RENAME | SCOPE_UNREGISTER), &(now + 10)),
        Err(Ok(Error::InvalidPauseExpiry))
    );
    assert_eq!(client.pause_state().scopes, SCOPE_REGISTER | SCOPE_RENAME);
    client.set_pause(&pauser, &SCOPE_RENAME, &(now + 900));
    assert_eq!(client.pause_state().until_rename, now + 900);
    client.set_pause(&pauser, &SCOPE_RENAME, &0);
    assert_eq!(client.pause_state().until_rename, 0);

    assert_eq!(
        client.try_register(&builder, &name(&env, "still paused")),
        Err(Ok(Error::Paused))
    );

    // Once a dated pause has run out, the scope can be set afresh.
    client.set_pause(&admin, &SCOPE_UNREGISTER, &(now + 5));
    set_sequence(&env, now + 5);
    client.set_pause(&pauser, &SCOPE_UNREGISTER, &(now + 6));
}

#[test]
fn clearing_a_scope_waits_for_the_queue_delay() {
    let (env, client, admin, builder) = setup();
    let pauser = holder(&env, &client, &admin, Role::Pauser);
    client.set_pause(&pauser, &(SCOPE_REGISTER | SCOPE_RENAME), &0);

    let id = client.clear_pause(&pauser, &SCOPE_REGISTER);
    assert_eq!(
        client.try_register(&builder, &name(&env, "too soon")),
        Err(Ok(Error::Paused))
    );
    assert_eq!(client.try_execute(&pauser, &id), Err(Ok(Error::TooEarly)));

    set_sequence(&env, env.ledger().sequence() + DELAY);
    client.execute(&builder, &id);
    client.register(&builder, &name(&env, "cleared"));
    // Only the listed scope is cleared.
    assert_eq!(client.pause_state().scopes, SCOPE_RENAME);
    assert_eq!(
        client.try_rename(&builder, &name(&env, "nope")),
        Err(Ok(Error::Paused))
    );
}

#[test]
fn a_queued_clear_is_void_once_its_proposer_loses_the_role() {
    let (env, client, admin, _builder) = setup();
    let pauser = holder(&env, &client, &admin, Role::Pauser);
    client.set_pause(&admin, &SCOPE_ALL, &0);
    let clear = client.clear_pause(&pauser, &SCOPE_ALL);
    let revoke = client.schedule(
        &admin,
        &PrivilegedAction::RevokeRole(pauser.clone(), Role::Pauser),
    );
    set_sequence(&env, env.ledger().sequence() + DELAY);
    client.execute(&admin, &revoke);

    assert_eq!(client.try_execute(&admin, &clear), Err(Ok(Error::NotAdmin)));
    assert_eq!(client.pause_state().scopes, SCOPE_ALL);
}

#[test]
fn scopes_and_the_global_flag_are_independent() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &name(&env, "cem"));
    client.set_pause(&admin, &SCOPE_RENAME, &0);
    client.set_paused(&admin, &true);
    assert!(client.paused());

    // The queued global unpause does not touch the scope.
    client.set_paused(&admin, &false);
    let pending = client.pending_actions(&0, &10);
    set_sequence(&env, env.ledger().sequence() + DELAY);
    client.execute(&admin, &pending.get(0).unwrap().id);
    assert!(!client.paused());
    assert_eq!(client.pause_state().scopes, SCOPE_RENAME);
    assert_eq!(
        client.try_rename(&builder, &name(&env, "nope")),
        Err(Ok(Error::Paused))
    );
    client.unregister(&builder);
}

#[test]
fn empty_name_still_wins_over_pause() {
    let (env, client, admin, builder) = setup();
    client.set_pause(&admin, &SCOPE_ALL, &0);
    assert_eq!(
        client.try_register(&builder, &name(&env, "")),
        Err(Ok(Error::EmptyName))
    );
}
