#!/usr/bin/env bash
#
# Runs the integration suite (frontend/integration) against a local Stellar
# ledger: starts a pinned Quickstart container on a free loopback port, waits
# for Horizon, Soroban RPC and Friendbot, builds the kitewell Wasm and runs
# the tests. The container is removed on exit and its log is kept.
#
# Needs docker, the Stellar CLI, cargo with the wasm32v1-none target, curl
# and `npm ci`. Usage: npm run test:integration
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
for tool in docker stellar cargo curl node; do
  command -v "$tool" >/dev/null || { echo "Required executable not found: $tool" >&2; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Start a Docker daemon before running integration tests" >&2; exit 1; }

# Pinned by digest. Update the digest and the protocol the contracts target together.
image="stellar/quickstart@sha256:ba6e77efbf5fff3496a3498d27ac0008a0bba62b8d6de49c7d9a2b0cc7a669e5"
container="kitewell-integration-$$"
log="${KITEWELL_INTEGRATION_LOG:-$root/kitewell-quickstart.log}"
passphrase="Standalone Network ; February 2017"

cleanup() {
  status="$?"
  docker logs "$container" > "$log" 2>&1 || true
  docker rm -f "$container" >/dev/null 2>&1 || true
  if ((status)); then
    echo "Integration run failed; last lines of $log:" >&2
    tail -n 120 "$log" >&2 || true
  fi
}
trap cleanup EXIT

# Docker picks a free loopback port, so a developer's own ledger on 8000 is not disturbed.
docker run -d --name "$container" -p 127.0.0.1::8000 "$image" --local >/dev/null
published="$(docker port "$container" 8000/tcp | head -n1)"
export KITEWELL_INTEGRATION_HORIZON="http://$published"
export KITEWELL_INTEGRATION_RPC="$KITEWELL_INTEGRATION_HORIZON/soroban/rpc"
export KITEWELL_INTEGRATION_FRIENDBOT="$KITEWELL_INTEGRATION_HORIZON/friendbot"
export KITEWELL_INTEGRATION_PASSPHRASE="$passphrase"
echo "Quickstart container $container on $KITEWELL_INTEGRATION_HORIZON"

probe_account="$(node --input-type=module -e "import {Keypair} from '@stellar/stellar-sdk'; console.log(Keypair.random().publicKey())")"
ready=0
# Up to 6 minutes: the first start on a shared runner is slow.
for ((attempt = 0; attempt < 90; attempt++)); do
  if curl -fsS --max-time 2 "$KITEWELL_INTEGRATION_HORIZON" | grep -Fq "$passphrase" &&
    curl -fsS --max-time 2 "$KITEWELL_INTEGRATION_RPC" -H 'Content-Type: application/json' \
      --data '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q '"healthy"' &&
    curl -fsS --max-time 12 "$KITEWELL_INTEGRATION_FRIENDBOT?addr=$probe_account" >/dev/null 2>&1; then
    ready=1
    break
  fi
  if [[ "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null)" != "true" ]]; then
    echo "Quickstart container stopped before its services were ready" >&2
    exit 1
  fi
  sleep 4
done
((ready)) || { echo "Quickstart services did not become healthy within the deadline" >&2; exit 1; }
echo "Horizon, Soroban RPC and Friendbot are ready"

stellar contract build --manifest-path contracts/Cargo.toml --package kitewell --locked
export KITEWELL_INTEGRATION_WASM="$root/contracts/target/wasm32v1-none/release/kitewell.wasm"
npm run test:integration -w frontend
