# VestMarket

[Business pitch (PDF)](VestMarket-Pitch.pdf) · [Protocol](spec/vestmarket.md) · [Preprod instructions](spec/preprod-runbook.md)

VestMarket lets grant recipients sell remaining vesting rights to buyers for ADA without accelerating the original schedule. Use Node.js 24, npm, Just and Aiken v1.1.24. Run commands from this directory.

## [Abrir la demo interactiva en Vercel](https://vestmarket-vestmarket.vercel.app/demo.html)

Puedes comparar ofertas, simular una compra y consultar el calendario en **Mis posiciones** sin conectar una billetera. La demo usa activos ficticios y guarda las operaciones en tu navegador. El selector de idioma ofrece español, inglés y portugués de Brasil.

Las operaciones en Cardano Preprod se realizaron por separado con dos billeteras de prueba. Consulta el [despliegue de los contratos](blueprint/deployments.preprod.json) y las [transacciones de bloqueo, venta y retiro](blueprint/e2e.preprod.json). Para usar la interfaz de billetera, ejecuta el servidor local con tu propia clave de proveedor.

## Probar la aplicación en español

Ejecuta `just frontend` y abre [el mercado de demostración](http://127.0.0.1:3000/demo.html).
Sin proveedor configurado, la página principal también abre esta vista.
Si ya compilaste el proyecto, puedes arrancarlo con `node frontend/server.mjs`.

La demo incluye 10 000 ADA ficticios y una posición inicial. En **Mercado** puedes
ordenar ofertas, guardar favoritas y simular una compra. En **Mis posiciones**
puedes retirar la parte liberada, publicar una oferta o retirarla. **Actividad**
muestra el historial. Pulsa **Modo demo** para reiniciar los datos locales.
Los precios son ficticios. **Mis posiciones** agrupa los tokens retirados por activo.
El descuento medio incluye solo ofertas por debajo del valor simulado.
En **Mis posiciones** puedes crear un bloqueo de ADA de 1 a 3650 días.
Consulta el gráfico en el detalle. La cartera muestra el retorno teórico de las
compras y avisos de liberación total a siete días o menos cuando se abre la vista.
El selector de tema está al pie de la página.
No hay comisiones ni liquidación de ventas entre usuarios en la simulación.

**Conectar billetera** abre la interfaz original en inglés en `/index.html`.
Las operaciones de la demo nunca se transfieren a la red.
La conexión distingue mainnet de testnet. Verifica en la billetera qué red de
pruebas está activa. Solo se autocompletan datos de un manifiesto de la red
seleccionada con `dryRun: false`.

Secondary OTC marketplace for Cardano linear vesting positions, enabling holders of time-locked ADA or native-token vesting schedules to sell future claim rights at a market-discovered discount without selling underlying tokens on spot exchanges.

## Team

- **Carlos Adrian Vizarreta Checya** ([@vizarreta](https://github.com/vizarreta)) — VestMarket, solo builder (Cardano DevX Hackathon)

## Overview

VestMarket wraps a linear vesting position in a transferable custody right:

1. A locker deposits ADA or native assets into `linear_vesting` with a withdraw-0 script credential (`Script(vesting_claim_router)`) as the `beneficiary`, while minting a one-shot `VEST_RIGHT` NFT via `vesting_right_nft`.
2. `vesting_claim_router(right_policy_id, right_asset_name)` authorizes claims only when a transaction includes an input at a verification-key address holding that `VEST_RIGHT` NFT and routes both the unlocked assets and the NFT back to that exact holder address.
3. The NFT holder can list the position on `vesting_market` for an exact rational ADA price (`price_num / price_den`) or cancel at any time without needing `Settings`.
4. A buyer settles the ask price atomically: `vesting_market` reads the protocol `fee_bps` and `treasury` from the `Settings` reference input, enforces `ceil(price_num / price_den)` settlement, routes `floor(price * fee_bps / 10000)` to `treasury`, tags both outputs with `InlineDatum(listing_out_ref)` against double satisfaction, and transfers the `VEST_RIGHT` NFT to the buyer.

## Architecture: Reused Patterns vs. New Code

| Component | Origin & Status | Description |
|-----------|-----------------|-------------|
| `cardano-init` monorepo & `.env` seam | Reused template + Windows `[windows]` recipes | Top-level `Justfile`, component `Justfile`s, `blueprint/` contract, `devnet/` harness |
| Credential authorization | [ContractsLibrary Aiken](https://github.com/input-output-hk/contracts-library-aiken/tree/14845802e638f57c1a241a667fcc3fda1ba042fe) | `on-chain/lib/vestmarket/utils.ak` calls `authorization.is_authorized` for signatures and script withdrawals. VestMarket defines the vesting schedule and settings transitions. |
| `vesting_right_nft`, `vesting_claim_router`, `vesting_market`, `unspendable` | **New VestMarket code** | One-shot claim-right NFT, parameterized withdraw-0 claim router, OTC listing escrow with 9 security invariants, unspendable CIP-33 reference host |
| `on-chain/lib/vestmarket/` (`types`, `utils`, `test_helpers`, `math.test`) | **New VestMarket code** | Shared datums/redeemers, rational math, anti-dust checks, 47 unit/adversarial tests, 3 property tests |
| `off-chain/src/` (`contract.ts`, `node.ts`, `cli.ts`, `deploy-preprod.ts`, `preprod-e2e.ts`) | Base `node.ts`/`cli.ts` adapted + **New VestMarket SDK** | Browser-safe `VestMarketContract`, Plutus V3 codecs, deterministic Preprod deployer, two-wallet Preprod E2E script, Scalus UPLC test suite |
| `frontend/` (`server.mjs`, `lib/config.mjs`, `src/`) | **New VestMarket code** | Web UI with CIP-30 wallet support (My Positions, Marketplace with discount/implied-yield/APR analytics, Claim, Settings) + server-side Demeter/Yaci HTTP proxy |

## Cardano Preprod Addresses & Policy Identifiers

<!-- deployment:start -->
Preprod deployment recorded 2026-12-13T12:18:58.287Z

- Linear vesting address `addr_test1wry350fftucr2zts6nyqkemgeyzja62u08zunmvzkck6m0sx7ertl`
- Reference host address `addr_test1wq5gl6nh5rm8f3sgp2ka3mfu5skdt2fqhu0spsxnucesdeqxrttf6`
- Settings address `addr_test1wrp2fxwea47g9drerpt70rx6rjsqgy7dvu54ewsdrgpd7dsf79hs4`
- Marketplace address `addr_test1wppgy2zzpg2ez56q570j2ukw0nvrcma3cutrgqhqwey5vwcp6wzl9`
- Settings policy `c2a499d9ed7c82b4791857e78cda1ca00413cd67295cba0d1a02df36`
- Settings transaction `1df02d4f39c79fc5af39fadb4b44b798ef53dc4c8130ac34f177d69c8d82b5a1`
- Reference scripts transaction `dfab5ec8069143b8a6ed640926b598a423377fb7639443ca3e67db732a4b9bb0`
<!-- deployment:end -->

For a network session, supply your own `DEMETER_API_KEY` in the shell or ignored `off-chain/.env.local`, leave the local indexer blank, run `just frontend` and open `/index.html`. Connect a CIP-30 wallet set to Preprod. The local demo uses synthetic data. Never put a mnemonic in the frontend or in tracked files.


### Confirmed two-wallet trade on Preprod

The seller locked 10 tADA and listed the right for 6 tADA. After maturity,
the buyer withdrew 10 tADA and retained the NFT. The run resumed from the confirmed
listing after an indexer lookup failed. The position is now closed.

- VEST_RIGHT policy ID `cb1cb6f3a87ed44d237ab478867a907fcd201755a1645a0239d8d1a7`
- Claim router reward account `stake_test17rgtd5jau6tgwrrl00xa52xnnstd2lphf09xg3my7agzdhsas4yk5`
- [Public transaction report](blueprint/e2e.preprod.json)

[Settings](https://preprod.cardanoscan.io/transaction/1df02d4f39c79fc5af39fadb4b44b798ef53dc4c8130ac34f177d69c8d82b5a1) · [Reference scripts](https://preprod.cardanoscan.io/transaction/dfab5ec8069143b8a6ed640926b598a423377fb7639443ca3e67db732a4b9bb0) · [Lock](https://preprod.cardanoscan.io/transaction/0f7477177712f1410868f35dcb99cab92588d16137d883480e11669b0acf3f8f) · [List](https://preprod.cardanoscan.io/transaction/5841202c53cfd2f7d8826006de84160a78d7260ef2568be243d1d7be94b21d45) · [Buy](https://preprod.cardanoscan.io/transaction/2250c323132040bd5267ed98688074a0d974444da1baa914d91e14feb78a79b4) · [Claim](https://preprod.cardanoscan.io/transaction/5a1ff221e3d18506455a0a4a333a83a3595b2628a830f398a0ecc64fd9c33c3b)

Use the [Preprod runbook](spec/preprod-runbook.md) to reproduce this with separate test wallets.
Dry runs write `blueprint/deployments.preprod.dry-run.json` and preserve the live manifest.

| Validator / Asset | Type | Hash / Preprod Bech32 Address |
|-------------------|------|-------------------------------|
| `linear_vesting` | Spend | Hash: `c91a3d295f30350970d4c80b6768c9052ee95c79c5c9ed82b62dadbe`<br>Address: `addr_test1wry350fftucr2zts6nyqkemgeyzja62u08zunmvzkck6m0sx7ertl` |
| `unspendable` | Spend (CIP-33 reference host) | Hash: `288fea77a0f674c6080aadd8ed3ca42cd5a920bf1f00c0d3e63306e4`<br>Address: `addr_test1wq5gl6nh5rm8f3sgp2ka3mfu5skdt2fqhu0spsxnucesdeqxrttf6` |
| `settings` (`"SETTINGS"`) | Mint + Spend | Parameterized at deploy time by one-shot `seed_utxo` (determines `settingsPolicyId` & `settingsAddress`) |
| `vesting_market` | Spend | Parameterized by `(settings_policy_id, "SETTINGS")` |
| `vesting_right_nft` (`"VEST_RIGHT"`) | Mint | Parameterized per vesting position by one-shot `seed_utxo` |
| `vesting_claim_router` | Withdraw (0 ADA) | Parameterized per position by `(right_policy_id, "VEST_RIGHT")` |

## Historical execution costs (before ContractsLibrary integration)

These earlier measurements do not describe the current build. Regenerate using [`blueprint/plutus.json`](blueprint/plutus.json) and `aiken check` (`aiken v1.1.24`, Plutus V3):

| Validator | Unparameterized Size | Representative Test Scenario | Memory Units | CPU Steps |
|-----------|---------------------:|----------------------------|-------------:|----------:|
| `linear_vesting` | 2,038 B | Partial claim via withdraw-0 script beneficiary | 302,350 | 102,274,925 |
| `linear_vesting` | 2,038 B | Partial + final claim (VK beneficiary) | 703,712 | 240,584,214 |
| `linear_vesting` | 2,038 B | Locker clawback after `recovery_time` | 114,448 | 37,546,717 |
| `vesting_claim_router` | 1,887 B | Partial withdraw-0 claim with custody NFT | 568,617 | 186,803,253 |
| `vesting_market` | 1,993 B | `BuyListing` (fractional price + fee + tags) | 427,303 | 138,463,031 |
| `vesting_market` | 1,993 B | `CancelListing` (no `Settings` ref input) | 46,144 | 14,094,202 |
| `vesting_right_nft` | 444 B | Mint 1 `VEST_RIGHT` NFT (`seed_utxo`) | 53,049 | 16,947,041 |
| `settings` | 2,800 B | Mint singleton `SETTINGS` NFT | 254,780 | 80,599,187 |
| `settings` | 2,800 B | Propose + timelocked execute update | 610,006 | 204,568,683 |
| `unspendable` | 94 B | Always-fail spend check | 2,196 | 486,975 |

## Commands

### Require a live devnet for integration

With Yaci DevKit 0.12.0 running a local node and Yaci Store on their default
ports, use the provider script to publish the local endpoints. In PowerShell,
from `vestmarket/`, run the following before testing. The strict flag turns a
missing devnet into a failure. Do not commit local connection details.

```powershell
node devnet/scripts/set-env.mjs
$env:CARDANO_INIT_REQUIRE_DEVNET = '1'
just build
just test
```

After testing, remove the process flag with `Remove-Item Env:CARDANO_INIT_REQUIRE_DEVNET`
and clear local endpoints with `just -f devnet/Justfile clean` before switching
to Preprod. Keep test wallets separate from real wallets.

Locking a position registers a unique router reward account. The locker pays
the stake deposit on top of the locked amount and transaction fee. Reclaiming
that deposit is not implemented. The final withdrawal leaves the NFT in the
buyer's wallet and closes the vesting output.

### Quick Start

```bash
just build       # Compile Aiken validators -> blueprint/plutus.json, build off-chain SDK & frontend bundle
just test        # Run Aiken tests (50 tests), MeshJS/Scalus UPLC tests, frontend tests, and devnet check
just frontend    # Start CIP-30 frontend + Demeter/Yaci HTTP proxy on http://127.0.0.1:3000 (Preprod default)
just clean       # Remove build artifacts and generated blueprint/plutus.json
```

### Preprod Deployment & Two-Wallet E2E

Copy [`.env.example`](.env.example) / [`off-chain/.env.example`](off-chain/.env.example) to `off-chain/.env.local` (gitignored) and provide `DEMETER_API_KEY`, `MNEMONIC`, and `MNEMONIC_BUYER`.

```bash
just -f off-chain/Justfile deploy-preprod --dry-run   # Offline only
# For live commands set CARDANO_NETWORK=preprod in your shell first.
just -f off-chain/Justfile deploy-preprod                # Deploy Settings + CIP-33 reference scripts on Preprod
just -f off-chain/Justfile e2e-preprod                   # Run Wallet A -> Wallet B Lock/List/Buy/Claim E2E on Preprod
```

## Documentation & Specifications

- Protocol specification & 9 security invariants: [`spec/vestmarket.md`](spec/vestmarket.md)
- Architecture & environment decision log: [`spec/decisions.md`](spec/decisions.md)
- Preprod walkthrough & checklist: [`spec/preprod-runbook.md`](spec/preprod-runbook.md)
- Progress & pending secret configuration notes: [`spec/progress.md`](spec/progress.md)

## Internationalization (i18n)

Both the local market simulation (`/demo.html`) and the connected CIP-30 wallet interface (`/index.html`) support full runtime localization without page reloads:

- **Supported languages**: Spanish (`es`, regional locale `es-PE`, default and fallback), English (`en`, regional locale `en-US`), and Brazilian Portuguese (`pt-BR`, regional locale `pt-BR`).
- **Detection & persistence**: Resolves `localStorage` (`vestmarket.language.v1`) -> `navigator.languages` -> `es` fallback, automatically updating `<html lang>` and `document.title`.
- **Financial & timestamp safety**: Uses `Intl.NumberFormat` and `BigInt`-safe integer grouping for ADA/token balances, rejects ambiguous cross-locale decimal/thousand inputs, preserves exact contract timestamps, and stores language-neutral structured history records.
- **Validation command**:

```bash
npm --prefix frontend run i18n:check
```

- **i18n documentation**:
  - Architecture & API: [`docs/i18n.md`](docs/i18n.md)
  - Frontend string audit: [`docs/i18n-audit.md`](docs/i18n-audit.md)
  - Translator & contributor guide (including French `fr` example): [`docs/translation-guide.md`](docs/translation-guide.md)
  - Verification & test report: [`docs/i18n-test-report.md`](docs/i18n-test-report.md)
