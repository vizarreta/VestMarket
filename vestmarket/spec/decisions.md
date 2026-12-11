# VestMarket — Architecture & Environment Decisions

## 2026-12-11 — Native Windows toolchain + Yaci DevKit via Docker Desktop
- **Context**: The prompt referenced a Linux environment (`aikup`, `apt`), but the workspace runs on Windows (`Win32NT 10.0.26300.0`, PowerShell) with `wsl --list --verbose` denied in both sandboxed and unsandboxed checks.
- **Decision**: Install `just` (`1.59.0` via `winget`) and `aiken` (`v1.1.24` via `cargo install --locked`) natively on Windows, and target the official Docker distribution of Yaci DevKit (`yaci-devkit-docker.zip` with Docker Desktop) instead of the npm package `@bloxbean/yaci-devkit`.
- **Discarded alternatives**:
  1. Installing `@bloxbean/yaci-devkit` natively on Windows (explicitly unsupported per `devnet/scripts/devnet-test.sh`, which documents Linux x64 and macOS arm64 only).
  2. Configuring inside WSL (blocked by `Wsl/E_ACCESSDENIED` and user permission denial on `wsl`).
- **Reason**: Simplest path compatible with the active Windows workspace and documented in `devnet/README.md`.

## 2026-12-11 — ContractsLibrary integration deferred until post-FASE 0
- **Context**: Inspection of `on-chain/aiken.toml`, `on-chain/validators/giftcard.ak`, and `off-chain/package.json` confirmed the initial `cardano-init` commit (`2e66264`) did not pass `--contracts-library`, so `ContractsLibrary` is not yet present in the repo.
- **Decision**: Keep the base GiftCard template untouched during FASE 0 (`just build` / `just test` verification), and add `input-output-hk/contracts-library-aiken` in FASE 1 after the base build passes so real source types and functions can be inspected locally before writing `spec/vestmarket.md`.
- **Discarded alternatives**: Guessing or hardcoding `ContractsLibrary` types/APIs prior to fetching the package.
- **Reason**: Prevents API mismatch and complies with the FASE 0 rule not to alter contract logic before `just build` succeeds.
