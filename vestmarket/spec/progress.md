# VestMarket — Progress Log

## FASE 0 — Environment & Repository Inspection (Blocked on build/test permissions)

**Date:** 2026-12-11
**Host OS observed:** Windows (`Win32NT 10.0.26300.0`, PowerShell)

### 1. System Tools Status
- **`just` (`1.59.0`)**: Installed via `winget` (`Casey.Just`) at `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Casey.Just_Microsoft.Winget.Source_8wekyb3d8bbwe\just.exe` (added to Windows User `PATH`; requires a fresh shell or PATH refresh in the current runner session).
- **`aiken` (`v1.1.24+unknown`)**: Compiled and installed via `cargo install aiken --version 1.1.24 --locked` at `%USERPROFILE%\.cargo\bin\aiken.exe` (matches `compiler = "v1.1.24"` in `on-chain/aiken.toml`).
- **Pre-existing tools**: `node` `v24.14.1`, `npm` `11.11.0`, `pnpm`, `cargo`/`rustc` `1.100.0`, `git` `2.51.0` (`sh.exe` in `C:\Program Files\Git\bin`, `cp.exe`/`rm.exe` in `C:\Program Files\Git\usr\bin`), `docker` CLI `29.4.1`.
- **Missing / Not running**:
  - `yaci-devkit`: Not installed. Per `devnet/scripts/devnet-test.sh`, the npm CLI `@bloxbean/yaci-devkit` supports Linux x64 and macOS arm64 (not native Windows); on Windows, `devnet/README.md` points to the Yaci DevKit Docker distribution (`./bin/devkit.sh start`).
  - Docker Desktop Linux engine: Not currently running (`//./pipe/dockerDesktopLinuxEngine` not found via `docker ps`).
  - `cardano-init`: Not installed globally; inspected via `npx --yes cardano-init --help`.

### 2. `cardano-init --help` Inspection
Observed commands and options:
- **Commands**: `doctor`, `list`, `table`, `add`, `remove`, `help`.
- **Key options**: `--json`, `--icons`, `-n/--name`, `--on-chain`, `--off-chain`, `-f/--fullstack`, `-i/--infra`, `-d/--devnet`, `--formal-methods`, `--nix`, `--no-spec`, `-e/--allow-experimental`, `--contracts-library`, `--dry-run`, `--ignore-warning`, `--allow-mismatch-eras`.
- **ContractsLibrary integration flag**:
  `--contracts-library (Beta) Wire in the contracts-library: a gift card paused through its Settings protocol. Forces aiken (on-chain) and meshjs (off-chain)`.

### 3. `Justfile` Structure & ContractsLibrary Integration State
- **Root `Justfile`**:
  - `build`: runs `build-on-chain` then `build-off-chain`.
  - `test`: runs `build-on-chain`, `test-on-chain`, `test-off-chain`, `test-integration`.
  - `clean`: cleans `on-chain`, `off-chain`, `devnet`, and removes `blueprint/plutus.json`.
  - All recipes delegate to component `Justfile`s via `just -f <dir>/Justfile <target>`.
- **Real repository modules & files**:
  - `on-chain/`: `Justfile`, `aiken.toml` (`compiler = "v1.1.24"`, `plutus = "v3"`, dependency `aiken-lang/stdlib v4.0.0`), `lib/helpers.ak`, `validators/giftcard.ak` (`gift_card` minting policy and `redeem` spending validator). No `build/` or `packages/` yet.
  - `off-chain/`: `Justfile`, `package.json` (`@meshsdk/core` `2.0.1`, `dotenv` `^16.4.0`, `tsx`, `typescript`, `vitest`), `tsconfig.json`, `.env.example`, `scripts/bundle-blueprint.mjs`, `src/index.ts`, `src/contract.ts` (`GiftCardContract`), `src/node.ts`, `src/cli.ts`, `src/contract.test.ts`, `src/contract.integration.test.ts`. No `node_modules/` or `dist/` yet.
  - `devnet/`: `Justfile`, `README.md`, `integration.test.mjs`, `scripts/devnet-test.sh`, `scripts/set-env.mjs`.
  - `blueprint/`: `.gitkeep` only (`plutus.json` not yet generated).
  - `spec/`: `README.md`, `giftcard.md`.
- **ContractsLibrary status**:
  - The initial commit (`2e66264 chore: initial commit by cardano-init`) was generated **without** `--contracts-library`. Neither `input-output-hk/contracts-library-aiken` nor any `Settings` / `LinearVesting` validator exists in the repo yet.
  - Next step once FASE 0 builds: add `input-output-hk/contracts-library-aiken` to `on-chain/aiken.toml` and read the actual cloned Aiken sources before writing the spec or contracts.
- **Git repository note**:
  - The active git top-level is the parent directory of `vestmarket/`, which also contains unrelated unstaged deletions (`../DASHBOARD-*`). Commits for this project must stage only `vestmarket/` paths (`git add -- vestmarket/...`).

### 4. What Is Missing / Blocked for FASE 0 Completion
1. **Network / Unsandboxed build execution**:
   - `aiken build` in `on-chain/` cannot fetch `aiken-lang/stdlib v4.0.0` inside the offline sandbox (`Host desconocido`), and unsandboxed execution of `Set-Location "on-chain"; aiken build` was denied by user permission.
   - `npm install` in `off-chain/` cannot fetch `@meshsdk/core` inside the offline sandbox (`ENOTFOUND registry.npmjs.org`), and unsandboxed execution of `Set-Location "off-chain"; npm install ...` was denied by user permission.
   - Git for Windows `sh.exe` (required by `just` recipes using POSIX shell syntax) fails inside the sandbox with MSYS2 error `0xC0000022`.
2. **Docker Desktop & Yaci DevKit**:
   - Start Docker Desktop (with WSL 2 backend) so the Linux Docker engine pipe is available.
   - Download and extract the Yaci DevKit Docker ZIP (`yaci-devkit-docker.zip` from `bloxbean/yaci-devkit` releases) and verify `./bin/devkit.sh start`.
3. **Run in a normal Windows PowerShell or Git Bash terminal** (with `C:\Program Files\Git\usr\bin` in `PATH` or from Git Bash):
   ```bash
   just build
   just test
   ```
   No contract logic has been modified.
