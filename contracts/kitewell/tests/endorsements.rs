//! Builder-to-builder endorsements (#721).
//!
//! Each rule, the given and received caps, unregister and moderator cleanup,
//! list paging, and count invariants after mixed sequences are asserted
//! against the public client.

use kitewell::{EndorsementCounts, Error, Kitewell, KitewellClient, Role};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    vec, Address, Env, IntoVal, Map, String, Val, Vec,
};

const GIVEN_CAP: u32 = 10;
const RECEIVED_CAP: u32 = 20;

fn setup_with_admin() -> (Env, KitewellClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(Kitewell, (admin.clone(),));
    let client = KitewellClient::new(&env, &id);
    (env, client, id, admin)
}

fn setup() -> (Env, KitewellClient<'static>, Address) {
    let (env, client, id, _) = setup_with_admin();
    (env, client, id)
}

/// Apply the most recently queued privileged action at its earliest ledger.
fn execute_latest(env: &Env, client: &KitewellClient, caller: &Address) {
    let page = client.pending_actions(&0, &50);
    let pending = page.get(page.len() - 1).expect("queued action");
    env.ledger().with_mut(|info| {
        info.sequence_number = pending.earliest_ledger;
    });
    client.execute(caller, &pending.id);
}

fn register(client: &KitewellClient, env: &Env, address: &Address, name: &str) {
    client.register(address, &String::from_str(env, name));
}

fn counts(received: u32, given: u32) -> EndorsementCounts {
    EndorsementCounts { received, given }
}

fn endorse_event(
    env: &Env,
    contract_id: &Address,
    from: &Address,
    to: &Address,
) -> (Address, Vec<Val>, Val) {
    (
        contract_id.clone(),
        vec![
            env,
            symbol_short!("endorse").into_val(env),
            from.clone().into_val(env),
            to.clone().into_val(env),
        ],
        Map::<Val, Val>::new(env).into_val(env),
    )
}

fn revoke_event(
    env: &Env,
    contract_id: &Address,
    from: &Address,
    to: &Address,
) -> (Address, Vec<Val>, Val) {
    (
        contract_id.clone(),
        vec![
            env,
            symbol_short!("revoke").into_val(env),
            from.clone().into_val(env),
            to.clone().into_val(env),
        ],
        Map::<Val, Val>::new(env).into_val(env),
    )
}

fn live_endorser_count(client: &KitewellClient, target: &Address) -> u32 {
    let mut total = 0u32;
    let mut start = 0u32;
    loop {
        let page = client.list_builders(&start, &50);
        if page.is_empty() {
            break;
        }
        let mut i = 0;
        while i < page.len() {
            if let Some(candidate) = page.get(i) {
                if client.has_endorsed(&candidate, target) {
                    total += 1;
                }
            }
            i += 1;
        }
        start += page.len();
        if page.len() < 50 {
            break;
        }
    }
    total
}

fn live_given_count(client: &KitewellClient, from: &Address) -> u32 {
    let mut total = 0u32;
    let mut start = 0u32;
    loop {
        let page = client.list_builders(&start, &50);
        if page.is_empty() {
            break;
        }
        let mut i = 0;
        while i < page.len() {
            if let Some(candidate) = page.get(i) {
                if client.has_endorsed(from, &candidate) {
                    total += 1;
                }
            }
            i += 1;
        }
        start += page.len();
        if page.len() < 50 {
            break;
        }
    }
    total
}

fn assert_counts_match_live_pairs(client: &KitewellClient, address: &Address) {
    let stored = client.endorsement_counts(address);
    assert_eq!(stored.received, live_endorser_count(client, address));
    assert_eq!(stored.given, live_given_count(client, address));
}

#[test]
fn endorse_records_pair_and_both_counts() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    client.endorse(&a, &b);

    assert!(client.has_endorsed(&a, &b));
    assert!(!client.has_endorsed(&b, &a));
    assert_eq!(client.endorsement_counts(&a), counts(0, 1));
    assert_eq!(client.endorsement_counts(&b), counts(1, 0));
}

#[test]
fn endorse_requires_from_auth() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);

    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    env.set_auths(&[]);

    assert!(client.try_endorse(&a, &b).is_err());
    assert!(!client.has_endorsed(&a, &b));
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));
}

#[test]
fn revoke_requires_from_auth() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    client.endorse(&a, &b);

    env.set_auths(&[]);
    assert!(client.try_revoke_endorsement(&a, &b).is_err());
    assert!(client.has_endorsed(&a, &b));
}

#[test]
fn endorse_rejects_unregistered_parties() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let stranger = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    assert_eq!(
        client.try_endorse(&stranger, &b),
        Err(Ok(Error::NotRegistered))
    );
    assert_eq!(
        client.try_endorse(&a, &stranger),
        Err(Ok(Error::NotRegistered))
    );
    assert!(!client.has_endorsed(&a, &b));
}

#[test]
fn endorse_rejects_self() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    register(&client, &env, &a, "ada");

    assert_eq!(client.try_endorse(&a, &a), Err(Ok(Error::SelfEndorsement)));
    assert_eq!(client.endorsement_counts(&a), counts(0, 0));
}

#[test]
fn endorse_rejects_repeat_pair() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    client.endorse(&a, &b);
    assert_eq!(client.try_endorse(&a, &b), Err(Ok(Error::AlreadyEndorsed)));
    assert_eq!(client.endorsement_counts(&a), counts(0, 1));
    assert_eq!(client.endorsement_counts(&b), counts(1, 0));
}

#[test]
fn endorse_and_revoke_blocked_while_paused() {
    let (env, client, _, admin) = setup_with_admin();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    client.endorse(&a, &b);
    client.set_paused(&admin, &true);

    let c = Address::generate(&env);
    // Registration is also paused, so use the already-registered pair.
    assert_eq!(
        client.try_revoke_endorsement(&a, &b),
        Err(Ok(Error::Paused))
    );
    assert!(client.has_endorsed(&a, &b));

    client.set_paused(&admin, &false);
    execute_latest(&env, &client, &admin);
    register(&client, &env, &c, "lin");
    client.set_paused(&admin, &true);
    assert_eq!(client.try_endorse(&a, &c), Err(Ok(Error::Paused)));
    assert!(!client.has_endorsed(&a, &c));
}

#[test]
fn revoke_removes_pair_and_counts() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    client.endorse(&a, &b);

    client.revoke_endorsement(&a, &b);

    assert!(!client.has_endorsed(&a, &b));
    assert_eq!(client.endorsement_counts(&a), counts(0, 0));
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));
}

#[test]
fn revoke_rejects_missing_pair() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    assert_eq!(
        client.try_revoke_endorsement(&a, &b),
        Err(Ok(Error::NotEndorsed))
    );
}

#[test]
fn given_cap_uses_dedicated_error() {
    let (env, client, _) = setup();
    let from = Address::generate(&env);
    register(&client, &env, &from, "ada");

    let mut targets = Vec::new(&env);
    let mut i = 0u32;
    while i < GIVEN_CAP {
        let target = Address::generate(&env);
        register(&client, &env, &target, "peer");
        client.endorse(&from, &target);
        targets.push_back(target);
        i += 1;
    }

    assert_eq!(client.endorsement_counts(&from).given, GIVEN_CAP);

    let extra = Address::generate(&env);
    register(&client, &env, &extra, "extra");
    assert_eq!(
        client.try_endorse(&from, &extra),
        Err(Ok(Error::EndorsementCap))
    );
    assert!(!client.has_endorsed(&from, &extra));

    // Cap, then revoke one, then endorse again.
    let first = targets.get(0).unwrap();
    client.revoke_endorsement(&from, &first);
    client.endorse(&from, &extra);
    assert!(client.has_endorsed(&from, &extra));
    assert_eq!(client.endorsement_counts(&from).given, GIVEN_CAP);
}

#[test]
fn mutual_endorsements_are_independent() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    client.endorse(&a, &b);
    client.endorse(&b, &a);

    assert!(client.has_endorsed(&a, &b));
    assert!(client.has_endorsed(&b, &a));
    assert_eq!(client.endorsement_counts(&a), counts(1, 1));
    assert_eq!(client.endorsement_counts(&b), counts(1, 1));
}

#[test]
fn list_endorsers_pages_and_handles_edges() {
    let (env, client, _) = setup();
    let target = Address::generate(&env);
    register(&client, &env, &target, "star");

    let mut endorsers = Vec::new(&env);
    let mut i = 0u32;
    while i < 3 {
        let from = Address::generate(&env);
        register(&client, &env, &from, "fan");
        client.endorse(&from, &target);
        endorsers.push_back(from);
        i += 1;
    }

    let first = client.list_endorsers(&target, &0, &2);
    assert_eq!(first.len(), 2);
    assert_eq!(first.get(0), endorsers.get(0));
    assert_eq!(first.get(1), endorsers.get(1));

    let second = client.list_endorsers(&target, &2, &2);
    assert_eq!(second.len(), 1);
    assert_eq!(second.get(0), endorsers.get(2));

    assert_eq!(client.list_endorsers(&target, &3, &2).len(), 0);
    assert_eq!(client.list_endorsers(&target, &99, &10).len(), 0);
    assert_eq!(client.list_endorsers(&target, &0, &0).len(), 0);
}

#[test]
fn received_cap_uses_dedicated_error() {
    let (env, client, _) = setup();
    let target = Address::generate(&env);
    register(&client, &env, &target, "star");

    let mut endorsers = Vec::new(&env);
    let mut i = 0u32;
    while i < RECEIVED_CAP {
        let from = Address::generate(&env);
        register(&client, &env, &from, "fan");
        client.endorse(&from, &target);
        endorsers.push_back(from);
        i += 1;
    }

    assert_eq!(client.endorsement_counts(&target).received, RECEIVED_CAP);
    assert_eq!(client.list_endorsers(&target, &0, &100).len(), RECEIVED_CAP);

    let extra = Address::generate(&env);
    register(&client, &env, &extra, "extra");
    assert_eq!(
        client.try_endorse(&extra, &target),
        Err(Ok(Error::EndorsementReceivedCap))
    );
    assert!(!client.has_endorsed(&extra, &target));
    assert_eq!(client.endorsement_counts(&extra), counts(0, 0));
    assert_eq!(client.endorsement_counts(&target).received, RECEIVED_CAP);

    // A freed slot can be taken again, by revoke or by an endorser leaving.
    let first = endorsers.get(0).unwrap();
    client.revoke_endorsement(&first, &target);
    client.endorse(&extra, &target);
    assert!(client.has_endorsed(&extra, &target));

    let second = endorsers.get(1).unwrap();
    client.unregister(&second);
    assert_eq!(
        client.endorsement_counts(&target).received,
        RECEIVED_CAP - 1
    );
    client.endorse(&first, &target);
    assert_eq!(client.endorsement_counts(&target).received, RECEIVED_CAP);
}

#[test]
fn unregister_clears_pairs_and_keeps_remaining_counts() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    register(&client, &env, &c, "lin");

    client.endorse(&a, &b);
    client.endorse(&c, &b);
    client.endorse(&b, &c);

    client.unregister(&b);

    assert_eq!(client.get_builder(&b), None);
    assert!(!client.has_endorsed(&a, &b));
    assert!(!client.has_endorsed(&c, &b));
    assert!(!client.has_endorsed(&b, &c));
    assert_eq!(client.endorsement_counts(&a), counts(0, 0));
    assert_eq!(client.endorsement_counts(&c), counts(0, 0));
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));
    assert_eq!(client.list_endorsers(&b, &0, &10).len(), 0);
}

#[test]
fn unregister_then_reregister_starts_with_clean_endorsements() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    client.endorse(&a, &b);

    client.unregister(&b);
    register(&client, &env, &b, "gus-again");

    assert!(!client.has_endorsed(&a, &b));
    assert_eq!(client.endorsement_counts(&a), counts(0, 0));
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));

    client.endorse(&a, &b);
    assert!(client.has_endorsed(&a, &b));
    assert_eq!(client.endorsement_counts(&b), counts(1, 0));
}

#[test]
fn moderate_remove_clears_endorsements_like_unregister() {
    let (env, client, _, admin) = setup_with_admin();
    let moderator = Address::generate(&env);
    client.grant_role(&admin, &moderator, &Role::Moderator);
    execute_latest(&env, &client, &admin);

    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    register(&client, &env, &c, "lin");

    client.endorse(&a, &b);
    client.endorse(&c, &b);
    client.endorse(&b, &c);
    client.endorse(&a, &c);

    client.moderate_remove(&moderator, &b, &1);

    assert_eq!(client.get_builder(&b), None);
    assert!(!client.has_endorsed(&a, &b));
    assert!(!client.has_endorsed(&c, &b));
    assert!(!client.has_endorsed(&b, &c));
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));
    assert_eq!(client.list_endorsers(&b, &0, &10).len(), 0);

    // Endorsements between the remaining builders are untouched, and the
    // slots the removed builder held are free again.
    assert!(client.has_endorsed(&a, &c));
    assert_eq!(client.endorsement_counts(&a), counts(0, 1));
    assert_eq!(client.endorsement_counts(&c), counts(1, 0));
    assert_eq!(client.list_endorsers(&c, &0, &10), vec![&env, a.clone()]);

    // The removed address cannot be endorsed or endorse while it is gone.
    assert_eq!(client.try_endorse(&a, &b), Err(Ok(Error::NotRegistered)));
    assert_eq!(client.try_endorse(&b, &a), Err(Ok(Error::NotRegistered)));

    // After the block is lifted it comes back with no old endorsements.
    client.lift_block(&moderator, &b);
    register(&client, &env, &b, "gus-again");
    assert_eq!(client.endorsement_counts(&b), counts(0, 0));
    assert!(!client.has_endorsed(&a, &b));
    client.endorse(&a, &b);
    assert_eq!(client.endorsement_counts(&a), counts(0, 2));
}

#[test]
fn moderate_remove_of_unregistered_address_leaves_endorsements_alone() {
    let (env, client, _, admin) = setup_with_admin();
    let moderator = Address::generate(&env);
    client.grant_role(&admin, &moderator, &Role::Moderator);
    execute_latest(&env, &client, &admin);

    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let stranger = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    client.endorse(&a, &b);

    client.moderate_remove(&moderator, &stranger, &1);

    assert!(client.has_endorsed(&a, &b));
    assert_eq!(client.endorsement_counts(&a), counts(0, 1));
    assert_eq!(client.endorsement_counts(&b), counts(1, 0));
}

#[test]
fn endorse_and_revoke_publish_both_addresses_as_topics() {
    let (env, client, contract_id) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");

    client.endorse(&a, &b);
    assert_eq!(
        env.events().all(),
        vec![&env, endorse_event(&env, &contract_id, &a, &b)]
    );

    client.revoke_endorsement(&a, &b);
    assert_eq!(
        env.events().all(),
        vec![&env, revoke_event(&env, &contract_id, &a, &b)]
    );
}

#[test]
fn rejected_endorse_publishes_nothing() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    register(&client, &env, &a, "ada");

    assert_eq!(client.try_endorse(&a, &a), Err(Ok(Error::SelfEndorsement)));
    assert!(env.events().all().events().is_empty());
}

#[test]
fn count_invariants_hold_after_mixed_sequence() {
    let (env, client, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let c = Address::generate(&env);
    let d = Address::generate(&env);
    register(&client, &env, &a, "ada");
    register(&client, &env, &b, "gus");
    register(&client, &env, &c, "lin");
    register(&client, &env, &d, "moe");

    client.endorse(&a, &b);
    client.endorse(&a, &c);
    client.endorse(&b, &c);
    client.endorse(&c, &a);
    client.endorse(&d, &a);
    client.revoke_endorsement(&a, &b);
    client.endorse(&b, &a);
    client.unregister(&c);
    register(&client, &env, &c, "lin-again");
    client.endorse(&c, &d);
    client.endorse(&d, &c);

    for address in [&a, &b, &c, &d] {
        assert_counts_match_live_pairs(&client, address);
    }

    assert!(!client.has_endorsed(&a, &c));
    assert!(!client.has_endorsed(&b, &c));
    assert!(!client.has_endorsed(&c, &a));
    assert!(client.has_endorsed(&c, &d));
}

#[test]
fn endorsement_error_discriminants_are_appended() {
    assert_eq!(Error::EmptyName as u32, 1);
    assert_eq!(Error::NotRegistered as u32, 6);
    assert_eq!(Error::AlreadyHasRole as u32, 7);
    assert_eq!(Error::RoleNotHeld as u32, 8);
    assert_eq!(Error::LastAdmin as u32, 9);
    assert_eq!(Error::Blocked as u32, 10);
    assert_eq!(Error::InvalidDelay as u32, 15);
    assert_eq!(Error::SelfEndorsement as u32, 16);
    assert_eq!(Error::AlreadyEndorsed as u32, 17);
    assert_eq!(Error::NotEndorsed as u32, 18);
    assert_eq!(Error::EndorsementCap as u32, 19);
    assert_eq!(Error::EndorsementReceivedCap as u32, 20);
}
