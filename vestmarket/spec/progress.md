# VestMarket — Progress Log

## FASE 0 — Environment & Base Build/Test (Completed with Yaci Docker note)

**Date:** 2026-12-11
**Host OS:** Windows (`Win32NT 10.0.26300.0`, PowerShell)

- Installed `just` (`1.59.0`) and `aiken` (`v1.1.24`) natively; verified `node v24.14.1`, `npm 11.11.0`, `git 2.51.0`.
- Added cross-platform `[unix]` and `[windows]` recipes to `Justfile`s.
- Audited `cardano-init --help`, `ContractsLibrary` integration contract, and base repo structure.

## FASE 1 — GATE & Self-Contained Contracts (Completed)

- Verified linear vesting lock, withdraw-0 `Script(vesting_claim_router)` beneficiary authorization, partial & final claim accrual, and strict `now > recovery_time` locker clawback in Aiken (`aiken check`) and via real Plutus V3 UPLC evaluation (`OfflineEvaluator` / Scalus).

## FASE 2 & FASE 3 — Specification, Settings, Claim Router & Market (Completed)

- Authored [`spec/vestmarket.md`](vestmarket.md) defining datums, redeemers, threat model, and all 9 security invariants.
- Implemented all 6 validators (`settings`, `vesting_right_nft`, `linear_vesting`, `vesting_claim_router`, `vesting_market`, `unspendable`) and shared modules in `on-chain/`.
- Verified **50/50** Aiken tests (47 unit/adversarial tests covering every invariant break attempt + 3 built-in `PRNG`/`Fuzzer` property tests over 100 iterations each, 347 checks, 0 errors, 0 warnings).

## FASE 4 — Off-Chain MeshJS SDK & Preprod Deployer (Completed)

- Implemented browser-safe [`off-chain/src/contract.ts`](../off-chain/src/contract.ts) (`Settings`, `Lock`, `Claim`, `CancelVesting`, `ListRightNFT`, `BuyListing`, `CancelListing`, `publishReferenceScripts`), [`off-chain/src/deploy-preprod.ts`](../off-chain/src/deploy-preprod.ts), [`off-chain/src/node.ts`](../off-chain/src/node.ts), and [`off-chain/src/cli.ts`](../off-chain/src/cli.ts).
- Verified full Settings -> Lock -> Partial Claim -> List -> Buy -> Final Claim -> CancelListing -> CancelVesting -> PublishReferenceScripts -> Native Token Lock & Partial Claim end-to-end under Plutus V3 `OfflineEvaluatorScalus` (`off-chain/src/contract.test.ts`).
- Generated offline Preprod dry-run manifest [`blueprint/deployments.preprod.json`](../blueprint/deployments.preprod.json).

## FASE 5 & FASE 7 — CIP-30 Frontend, Demeter/Yaci Proxy & Settings UI (Completed)

- Built `frontend/` (`server.mjs`, `lib/config.mjs`, `scripts/build.mjs`, `src/main.ts`, `src/helpers.ts`, `src/styles.css`, `index.html`, `Justfile`, `tests/frontend.test.mjs`) with:
  - Views: **My Positions**, **Marketplace** (ADA ask price, discount %, implied return % to vesting end, annualized APR %), **Claim**, and **Settings** (active parameters + propose/execute/cancel/deploy).
  - Server-side Demeter Blockfrost / Yaci proxy keeping `DEMETER_API_KEY` out of browser bundles.
  - Top-level `just frontend` target booting the app connected to Preprod by default (or Yaci automatically when `INDEXER_URL` is active).
- Verified 6/6 frontend tests + live HTTP server smoke probe (`200 OK` on `/` & `/app.js`, Demeter key non-leakage, graceful `503` when key missing).

## FASE 6 & FASE FINAL — Preprod Tooling, Runbook & Documentation (Scripts Ready; Pending Secrets/Docker)

- Implemented two-wallet Preprod E2E script [`off-chain/src/preprod-e2e.ts`](../off-chain/src/preprod-e2e.ts) (`just -f off-chain/Justfile e2e-preprod`) and documented full flow in [`spec/preprod-runbook.md`](preprod-runbook.md).
- Added root [`.env.example`](../.env.example) and updated [`README.md`](../README.md) with architecture, reused vs. new breakdown, Preprod validator hashes/addresses, measured script sizes/CPU/memory units, and commands.

## Pending Manual Steps (Requires User Secrets / Runtime / Host Network)

1. **Rebuild Aiken `stdlib` & Blueprint after `just clean`:**
   - Running `just clean` removed `on-chain/build/` (`aiken-lang/stdlib v4.0.0`) and `blueprint/plutus.json`. In this offline sandbox, `aiken build` cannot reach `api.github.com` to re-download `stdlib v4.0.0`, and unsandboxed `just -f on-chain/Justfile build` was denied by host policy.
   - From a normal online terminal, run `just build; just test` to fetch `stdlib v4.0.0`, regenerate `blueprint/plutus.json`, and run the full 50 Aiken tests + Scalus UPLC tests.
2. **Live Cardano Preprod Deployment & Two-Wallet E2E (FASE 6):**
   - Provide `DEMETER_API_KEY`, funded `MNEMONIC` (Wallet A), and funded `MNEMONIC_BUYER` (Wallet B) in `off-chain/.env.local`.
   - Run:
     - `just -f off-chain/Justfile deploy-preprod`
     - `just -f off-chain/Justfile e2e-preprod`
     - `just frontend` (connect Eternl/Lace CIP-30 wallet on Preprod)
3. **Local Yaci DevKit Docker E2E:**
   - Start Docker Desktop (Linux/WSL2 engine) and Yaci DevKit (`yaci-devkit-docker.zip`), run `node devnet/scripts/set-env.mjs`, then run `just test` (which automatically executes the Yaci live integration suite).
4. **Git Commit / Push:**
   - Previous unsandboxed `git` write operations were blocked by environment permissions; run `git add vestmarket/ && git commit` / `git push` from a normal user terminal when ready.
