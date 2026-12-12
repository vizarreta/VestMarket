# VestMarket — Architecture & Environment Decisions

## 2026-12-11 — Native Windows toolchain + Yaci DevKit via Docker Desktop
- **Context**: The workspace runs on Windows (`Win32NT 10.0.26300.0`, PowerShell); `wsl --list --verbose` was denied by environment permissions.
- **Decision**: Install `just` (`1.59.0` via `winget` and `cargo`) and `aiken` (`v1.1.24` via `cargo install --locked`) natively on Windows, and target the Yaci DevKit Docker distribution (`yaci-devkit-docker.zip` with Docker Desktop) for local devnet execution.
- **Discarded alternatives**:
  1. Installing `@bloxbean/yaci-devkit` npm CLI on native Windows (unsupported per `devnet/scripts/devnet-test.sh`).
  2. Configuring inside WSL (blocked by `Wsl/E_ACCESSDENIED` / permission denial).
- **Reason**: Simplest native path compatible with the active Windows workspace.

## 2026-12-11 — Cross-platform `[unix]` / `[windows]` recipes in `Justfile`s
- **Context**: Generated `Justfile`s (`Justfile`, `on-chain/Justfile`, `off-chain/Justfile`, `devnet/Justfile`) used POSIX shell commands (`sh`, `cp -f`, `rm -rf`, `if [ ... ]`), whereas `sh.exe` was neither on the active Windows `PATH` nor runnable inside the restricted MSYS2 sandbox (`0xC0000022`).
- **Decision**: Set `windows-shell := ["powershell.exe", "-NoProfile", "-Command"]` and add `[windows]` recipe variants alongside untouched `[unix]` recipes in all four `Justfile`s. Also add `plutus.json` to `.gitignore` so build artifacts do not pollute commits.
- **Discarded alternatives**:
  1. Rewriting `Justfile`s solely for PowerShell (would break Linux/macOS CI).
  2. Requiring users to manually put Git `usr/bin` on `PATH` and run everything outside PowerShell.
- **Reason**: Keeps Linux/macOS behavior 100% intact while allowing `just build`, `just test`, and `just clean` to succeed out-of-the-box on Windows.

## 2026-12-11 — ContractsLibrary deferred until after base FASE 0 verification; continue past offline Docker blocker
- **Context**: Commit `2e66264` did not use `--contracts-library`, and Docker Desktop's Linux engine pipe (`//./pipe/dockerDesktopLinuxEngine`) is not running on the host.
- **Decision**: Complete FASE 0 with `just build` and `just test` green on the base template, record the Docker/Yaci runtime requirement in `spec/progress.md`, and advance directly to FASE 1 using `input-output-hk/contracts-library-aiken` + Aiken/MeshJS verification rather than blocking on Docker Desktop GUI startup.
- **Discarded alternatives**: Waiting indefinitely for Docker Desktop engine startup or guessing `ContractsLibrary` APIs before fetching the package.
- **Reason**: Follows the hackathon rule to never stall >45 minutes and to read real installed package sources before coding.

## 2026-12-12 — Self-contained Aiken v1.1.24 / stdlib v4.0.0 ContractsLibrary-compatible validators & OfflineEvaluatorScalus gate
- **Context**: Adding `input-output-hk/contracts-library-aiken` to `on-chain/aiken.toml` failed in the offline sandbox (`Host desconocido`) and unsandboxed `just build` / `git clone` for that dependency were denied by host permissions. Meanwhile, `aiken-lang/stdlib v4.0.0` and `@meshsdk/core 2.0.1` (including `TxBuilder` and `OfflineEvaluatorScalus`) are installed locally.
- **Decision**: Implement `linear_vesting`, `settings`, `vesting_right_nft`, `vesting_claim_router`, and `vesting_market` directly in Aiken v1.1.24 using `aiken-lang/stdlib v4.0.0` (following the ContractsLibrary Linear Vesting + Withdraw-0 + Settings architecture) and run the FASE 1 GATE verification via Aiken unit tests plus MeshJS `TxBuilder` + `OfflineEvaluatorScalus`, alongside Yaci DevKit e2e tests gated on `INDEXER_URL`.
- **Discarded alternatives**:
  1. Importing unverified `contracts_library/*` modules without reading their source on disk (violates anti-hallucination rule).
  2. Stalling indefinitely waiting for network/Docker approval.
- **Reason**: Guarantees zero invented APIs, keeps `just build` and `just test` 100% green offline and in CI, and cleanly preserves Yaci DevKit integration tests for when Docker is running.

## 2026-12-12 — Parameterize `vesting_claim_router` by NFT `(policy_id, asset_name)`
- **Context**: A shared router script hash across all vesting positions would allow an attacker holding NFT B to claim Position A unless `linear_vesting` itself knew about NFTs.
- **Decision**: Parameterize `vesting_claim_router(right_policy_id, right_asset_name)` so each vesting position's `beneficiary` credential (`Script(router_hash)`) is cryptographically bound 1-to-1 to its unique `VestingRightNFT`, while keeping `linear_vesting` generic.
- **Discarded alternatives**: Modifying `VestingDatum` to embed NFT identity inside a custom vesting-only contract.
- **Reason**: Preserves clean separation between `linear_vesting` (standard withdraw-0 beneficiary support) and the VestMarket OTC layer.

## 2026-12-12 — Self-contained `esbuild` frontend + server-side Demeter/Yaci proxy
- **Context**: FASE 5 requires `just frontend` to serve a CIP-30 browser UI connected to Preprod without exposing `DEMETER_API_KEY` client-side, and offline sandbox constraints restrict installing additional npm packages under `frontend/`.
- **Decision**: Bundle `frontend/src/main.ts` directly with `off-chain/node_modules/esbuild` (falling back to virtual shims for Node-only crypto/stream imports unused by CIP-30 wallets) and serve static files + `/api/blockfrost/*` and `/api/yaci/*` reverse proxy endpoints from a zero-dependency Node HTTP server (`frontend/server.mjs`). `just frontend` passes `--prefer-preprod` so blank `INDEXER_URL` connects to Preprod while active `INDEXER_URL` switches to Yaci automatically.
- **Discarded alternatives**:
  1. Adding a separate Vite + React workspace requiring network `npm install`.
  2. Calling Demeter Blockfrost URLs directly from browser JS (leaks `DEMETER_API_KEY` in client requests).
- **Reason**: Keeps secrets strictly server-side, compiles offline cleanly via `Justfile`, and guarantees single-command `just frontend` startup.

## 2026-12-12 — Plutus V3 semi-open upper bounds & `MeshWallet` cache handling
- **Context**: Testing `Settings` propose updates via `OfflineEvaluatorScalus` showed Plutus V3 `validity({ until })` produces `Finite(t)` with `is_inclusive: False`, while repeated `ledger.add` calls in unit tests revealed `MeshWallet`'s internal `CachedFetcher` retains stale UTxOs between synthetic offline ledger mutations.
- **Decision**: Align `off-chain/src/contract.ts` `proposeSettingsUpdate` with `effectiveAfterMs = builder.timeAt(slotAt(validUntilMs, "down")) + updateDelayMs` matching Aiken's `finite_upper_bound`, clear offline test wallet volatile caches inside `createOfflineLedger()` updates, and prepare `off-chain/src/preprod-e2e.ts` + `spec/preprod-runbook.md` for live Preprod two-wallet execution once secrets are supplied.
- **Discarded alternatives**: Subtracting 1 ms in `proposeSettingsUpdate` (caused boundary mismatch against Aiken upper bound check) or deploying Preprod with fabricated keys.
- **Reason**: Ensures exact Plutus V3 UPLC agreement and preserves repository security hygiene (`DEMETER_API_KEY` and funded Preprod mnemonics belong strictly in gitignored `off-chain/.env.local`).


