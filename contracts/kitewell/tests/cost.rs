use kitewell::{Kitewell, KitewellClient};
use soroban_sdk::testutils::EnvTestConfig;

use soroban_sdk::{testutils::Address as _, Address, Env, String};

#[test]
fn registry_operations_stay_in_budget_as_index_grows() {
    // Soroban SDK 28 CPU estimates on the native contract harness, rounded
    // up with about 15% headroom. Each row is (length, register, list, unregister).
    // Register now probes the persistent removal record, so register and the
    // following unregister run above the pre-moderation ceilings. The action
    // queue keeps its delay and next id in instance storage, which every call
    // loads, so each ceiling carries a fixed allowance for that.
    // Unregister also reads the leaving builder's two endorsement lists. Those
    // are two more keys, and the harness charges each key access against every
    // entry the test environment holds, so that allowance grows with the length
    // here even though the call touches a fixed set of entries (see
    // `endorsement_footprint_does_not_grow_with_the_registry`).
    let budgets = [
        (1, 157_000, 45_000, 156_000),
        (10, 232_000, 75_000, 233_000),
        (25, 347_000, 124_000, 351_000),
        (50, 534_000, 204_000, 544_000),
    ];
    for (length, register_limit, list_limit, unregister_limit) in budgets {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let contract = env.register(Kitewell, (admin,));
        let client = KitewellClient::new(&env, &contract);
        let name = String::from_str(&env, "builder");
        let addresses: Vec<_> = (0..length).map(|_| Address::generate(&env)).collect();
        for address in &addresses {
            client.register(address, &name);
        }
        let new = Address::generate(&env);

        client.register(&new, &name);
        let register = env.cost_estimate().budget().cpu_instruction_cost();
        client.list_builders(&0, &50);
        let list = env.cost_estimate().budget().cpu_instruction_cost();
        client.unregister(&new);
        let unregister = env.cost_estimate().budget().cpu_instruction_cost();

        println!("length {length}: register {register}, list {list}, unregister {unregister}");
        for (name, measured, limit) in [
            ("register", register, register_limit),
            ("list_builders", list, list_limit),
            ("unregister", unregister, unregister_limit),
        ] {
            assert!(
                measured > 0 && measured <= limit,
                "{name} at length {length}: {measured} exceeds {limit}"
            );
        }
    }
}

/// Ledger entries one call reads and writes, as the host models them.
fn entries_touched(env: &Env) -> (u32, u32) {
    let resources = env.cost_estimate().resources();
    (
        resources.disk_read_entries + resources.memory_read_entries,
        resources.write_entries,
    )
}

#[test]
fn endorsement_footprint_does_not_grow_with_the_registry() {
    // A builder at both endorsement caps (10 given, 20 received) is the worst
    // case for cleanup. The entries each call touches must be the same for a
    // small and a large registry: nothing may probe one key per builder.
    const GIVEN: usize = 10;
    const RECEIVED: usize = 20;

    let mut measured = Vec::new();
    for bystanders in [0usize, 150] {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let contract = env.register(Kitewell, (admin,));
        let client = KitewellClient::new(&env, &contract);
        let name = String::from_str(&env, "builder");

        for _ in 0..bystanders {
            client.register(&Address::generate(&env), &name);
        }

        let hub = Address::generate(&env);
        client.register(&hub, &name);
        let targets: Vec<_> = (0..GIVEN).map(|_| Address::generate(&env)).collect();
        let fans: Vec<_> = (0..RECEIVED).map(|_| Address::generate(&env)).collect();
        for other in targets.iter().chain(fans.iter()) {
            client.register(other, &name);
        }
        for target in &targets[..GIVEN - 1] {
            client.endorse(&hub, target);
        }
        for fan in &fans {
            client.endorse(fan, &hub);
        }

        client.endorse(&hub, &targets[GIVEN - 1]);
        let endorse = entries_touched(&env);
        client.revoke_endorsement(&hub, &targets[GIVEN - 1]);
        let revoke = entries_touched(&env);
        client.endorse(&hub, &targets[GIVEN - 1]);

        client.endorsement_counts(&hub);
        let counts = entries_touched(&env);
        client.list_endorsers(&hub, &0, &50);
        let list = entries_touched(&env);

        assert_eq!(client.endorsement_counts(&hub).given, GIVEN as u32);
        assert_eq!(client.endorsement_counts(&hub).received, RECEIVED as u32);
        client.unregister(&hub);
        let unregister = entries_touched(&env);

        println!(
            "bystanders {bystanders}: endorse {endorse:?}, revoke {revoke:?}, \
             counts {counts:?}, list_endorsers {list:?}, unregister {unregister:?}"
        );
        measured.push([endorse, revoke, counts, list, unregister]);
    }

    assert_eq!(
        measured[0], measured[1],
        "entries touched changed with the registry size"
    );

    // Absolute ceilings, as (reads, writes). The worst-case unregister rewrites
    // one list for each of the 30 counterparties plus the builder's own rows,
    // which stays under the 50 written entries a transaction may carry.
    let [endorse, revoke, counts, list, unregister] = measured[1];
    for (name, (reads, writes), read_limit, write_limit) in [
        ("endorse", endorse, 8, 3),
        ("revoke_endorsement", revoke, 8, 3),
        ("endorsement_counts", counts, 4, 0),
        ("list_endorsers", list, 3, 0),
        ("unregister", unregister, 40, 40),
    ] {
        assert!(
            reads <= read_limit && writes <= write_limit,
            "{name}: {reads} reads / {writes} writes exceed {read_limit} / {write_limit}"
        );
    }
}
