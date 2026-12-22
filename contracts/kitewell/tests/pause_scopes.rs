//! Per-function pause scopes and ledger expiry (#731).
//!
//! Each builder-facing write checks only its own scope plus the global one.
//! An expired pause is inactive on the next read, with no unpause transaction.

use kitewell::{
    Error, Kitewell, KitewellClient, PauseState, SCOPE_ALL, SCOPE_REGISTER, SCOPE_RENAME,
    SCOPE_UNREGISTER,
};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    Address, Env, String, Symbol,
};

fn setup() -> (Env, KitewellClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(Kitewell, ());
    let client = KitewellClient::new(&env, &id);
    let admin = Address::generate(&env);
    let builder = Address::generate(&env);
    client.init(&admin);
    (env, client, admin, builder)
}

fn set_sequence(env: &Env, sequence: u32) {
    env.ledger().with_mut(|info| {
        info.sequence_number = sequence;
    });
}

#[test]
fn register_scope_blocks_register_and_leaves_unregister_open() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &String::from_str(&env, "cem"));
    client.set_pause(&admin, &SCOPE_REGISTER, &0);

    assert!(client.paused());
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "again")),
        Err(Ok(Error::Paused))
    );
    client.rename(&builder, &String::from_str(&env, "renamed"));
    client.unregister(&builder);
    assert_eq!(client.get_builder(&builder), None);
}

#[test]
fn rename_scope_blocks_only_rename() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &String::from_str(&env, "cem"));
    client.set_pause(&admin, &SCOPE_RENAME, &0);

    assert!(!client.paused());
    assert_eq!(
        client.try_rename(&builder, &String::from_str(&env, "nope")),
        Err(Ok(Error::Paused))
    );
    client.unregister(&builder);
    client.register(&builder, &String::from_str(&env, "back"));
}

#[test]
fn unregister_scope_blocks_only_unregister() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &String::from_str(&env, "cem"));
    client.set_pause(&admin, &SCOPE_UNREGISTER, &0);

    assert!(!client.paused());
    assert_eq!(client.try_unregister(&builder), Err(Ok(Error::Paused)));
    client.rename(&builder, &String::from_str(&env, "still"));
    client.register(&builder, &String::from_str(&env, "again"));
}

#[test]
fn global_scope_blocks_every_builder_write() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &String::from_str(&env, "cem"));
    client.set_pause(&admin, &SCOPE_ALL, &0);

    assert!(client.paused());
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "x")),
        Err(Ok(Error::Paused))
    );
    assert_eq!(
        client.try_rename(&builder, &String::from_str(&env, "y")),
        Err(Ok(Error::Paused))
    );
    assert_eq!(client.try_unregister(&builder), Err(Ok(Error::Paused)));
}

#[test]
fn clearing_global_leaves_individual_scopes() {
    let (env, client, admin, builder) = setup();
    client.register(&builder, &String::from_str(&env, "cem"));
    client.set_pause(&admin, &(SCOPE_ALL | SCOPE_REGISTER), &0);
    client.clear_pause(&admin, &SCOPE_ALL);

    let state = client.pause_state();
    assert_eq!(state.scopes, SCOPE_REGISTER);
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "x")),
        Err(Ok(Error::Paused))
    );
    client.rename(&builder, &String::from_str(&env, "ok"));
    client.unregister(&builder);
}

#[test]
fn expiry_in_the_same_ledger_is_already_inactive() {
    let (env, client, admin, builder) = setup();
    set_sequence(&env, 40);
    client.set_pause(&admin, &SCOPE_REGISTER, &40);

    assert!(!client.paused());
    assert_eq!(client.pause_state().scopes, 0);
    client.register(&builder, &String::from_str(&env, "cem"));
}

#[test]
fn expiry_in_the_past_is_inactive_without_a_transaction() {
    let (env, client, admin, builder) = setup();
    set_sequence(&env, 50);
    client.set_pause(&admin, &SCOPE_ALL, &40);

    assert!(!client.paused());
    client.register(&builder, &String::from_str(&env, "cem"));
    client.rename(&builder, &String::from_str(&env, "later"));
    client.unregister(&builder);
}

#[test]
fn advancing_the_ledger_expires_a_future_pause() {
    let (env, client, admin, builder) = setup();
    set_sequence(&env, 10);
    client.set_pause(&admin, &SCOPE_REGISTER, &12);
    assert!(client.paused());
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "blocked")),
        Err(Ok(Error::Paused))
    );

    set_sequence(&env, 12);
    assert!(!client.paused());
    client.register(&builder, &String::from_str(&env, "open"));
}

#[test]
fn legacy_paused_flag_reads_as_global_pause() {
    let (env, client, _admin, builder) = setup();
    let id = client.address.clone();
    env.as_contract(&id, || {
        env.storage()
            .instance()
            .set(&Symbol::new(&env, "PAUSED"), &true);
    });

    assert!(client.paused());
    assert_eq!(client.pause_state().scopes, SCOPE_ALL);
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "cem")),
        Err(Ok(Error::Paused))
    );
}

#[test]
fn paused_and_legacy_event_stay_compatible() {
    let (env, client, admin, _builder) = setup();
    client.set_paused(&admin, &true);
    assert_eq!(
        env.events().all().events().len(),
        1,
        "set_paused still publishes only the legacy paused event"
    );
    assert!(client.paused());

    client.set_pause(&admin, &SCOPE_RENAME, &0);
    assert!(
        env.events().all().events().len() >= 2,
        "set_pause publishes the compatibility paused event and the scoped pause event"
    );
    let _ = symbol_short!("pause");
}

#[test]
fn empty_name_still_wins_over_pause() {
    let (env, client, admin, builder) = setup();
    client.set_pause(&admin, &SCOPE_REGISTER, &0);
    assert_eq!(
        client.try_register(&builder, &String::from_str(&env, "")),
        Err(Ok(Error::EmptyName))
    );
}

#[test]
fn pauser_and_unpauser_can_be_granted_separately() {
    let (env, client, admin, _builder) = setup();
    let pauser = Address::generate(&env);
    let unpauser = Address::generate(&env);
    let stranger = Address::generate(&env);
    client.set_pause_roles(&admin, &pauser, &unpauser);

    assert_eq!(
        client.try_set_pause(&stranger, &SCOPE_REGISTER, &0),
        Err(Ok(Error::NotAdmin))
    );
    client.set_pause(&pauser, &SCOPE_REGISTER, &0);
    assert!(client.paused());
    assert_eq!(
        client.try_clear_pause(&pauser, &SCOPE_REGISTER),
        Err(Ok(Error::NotAdmin))
    );
    client.clear_pause(&unpauser, &SCOPE_REGISTER);
    assert!(!client.paused());
}

#[test]
fn pause_state_returns_active_scopes_and_expiry() {
    let (env, client, admin, _builder) = setup();
    set_sequence(&env, 5);
    client.set_pause(&admin, &SCOPE_RENAME, &9);
    let state: PauseState = client.pause_state();
    assert_eq!(state.scopes, SCOPE_RENAME);
    assert_eq!(state.until_rename, 9);
    assert_eq!(state.until_register, 0);
}
