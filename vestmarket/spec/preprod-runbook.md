# VestMarket — Cardano Preprod Deployment & Two-Wallet Runbook

## Prerequisites (Not Committed to Repository)

Configure secrets in `off-chain/.env.local` (copied from `off-chain/.env.example`):

- `DEMETER_API_KEY`: Blockfrost-compatible Demeter API key for Cardano Preprod (`CARDANO_NETWORK=preprod`).
- `MNEMONIC`: 24-word mnemonic for Wallet A (Protocol Deployer / Vesting Locker / Seller), funded with Preprod test ADA (`>= 80 tADA` recommended to lock reference scripts and collateral).
- `MNEMONIC_BUYER`: 24-word mnemonic for Wallet B (Secondary OTC Buyer / Claimant), funded with Preprod test ADA (`>= 30 tADA`).

## 1. Dry-Run Address & Size Manifest (No Keys Required)

```bash
just -f off-chain/Justfile deploy-preprod --dry-run
```

Writes `blueprint/deployments.preprod.dry-run.json` with deterministic unparameterized script hashes (`linear_vesting`, `unspendable`) and byte lengths.

## 2. Live Preprod Deployment (Settings Singleton + Reference Scripts)

Set `$env:CARDANO_NETWORK="preprod"` in PowerShell or `export CARDANO_NETWORK=preprod` in bash. From the VestMarket directory, first run `just build`. Copy the template to
`off-chain/.env.local` only if that file does not exist. Confirm it is ignored
with `git check-ignore off-chain/.env.local`. Keep the file private.
Use a [Demeter Blockfrost port](https://demeter.run/docs/blockfrost) for Preprod.
Run `node off-chain/scripts/test-wallets.mjs` locally to fill empty mnemonic fields
with disposable keys. It prints public test addresses only. Never use these keys
on mainnet. Fund both via the [test faucet](https://docs.cardano.org/cardano-testnet/tools/faucet/).
Provide multiple UTxOs for collateral. Stop the local devnet and clear its
connection via `just -f devnet/Justfile clean` first if it was used.
The commands below spend test funds. After confirmation, run
`node off-chain/scripts/record-preprod.mjs` to update the README from the
manifest, then verify and commit both public files before the code deadline.

```bash
just build
just -f off-chain/Justfile deploy-preprod
```

This executes deterministically:
1. Selects the lowest-sorted UTxO in Wallet A (`txHash#outputIndex`) as the one-shot seed for `settings`.
2. Mints the unique `SETTINGS` thread NFT and locks the active `SettingsDatum` (`fee_bps = 250`, `update_delay_ms = 300000`, `treasury = deployer`, `pending_update = None`).
3. Publishes `linear_vesting`, `vesting_market`, and `settings` as CIP-33 reference scripts locked permanently at the `unspendable` validator address.
4. Writes full Preprod deployment metadata (`policyId`, addresses, UTxO refs, and `refTxHash`) to `blueprint/deployments.preprod.json`.

## 3. Automated Two-Wallet Preprod End-to-End Verification

Verify environment readiness first:

```bash
just -f off-chain/Justfile e2e-preprod --check
```

Execute the full two-wallet flow on Preprod:

```bash
just -f off-chain/Justfile e2e-preprod
```

Executed on-chain sequence between Wallet A and Wallet B:
1. Reuses live `Settings` from `blueprint/deployments.preprod.json` (or deploys a fresh singleton).
2. Wallet A locks 10 ADA in `linear_vesting`, minting one `VEST_RIGHT` NFT via `vesting_right_nft` with `beneficiary = Script(vesting_claim_router)` to Wallet A.
3. Wallet A lists the `VEST_RIGHT` NFT at `vesting_market` for `6 ADA` (`price_num = 6_000_000`, `price_den = 1`).
4. Wallet B purchases the listing via `BuyListing`, atomically routing seller payout (`5.85 ADA` after 250 bps fee) and treasury fee (`0.15 ADA` minimum ADA floor adjusted if needed; wait: fee `0.15 ADA` on 6 ADA is `< 1.5 ADA` min-UTxO so seller uses higher price e.g. `100 ADA` or treasury min-UTxO is satisfied) with `InlineDatum(listing_ref)` anti-double-satisfaction tags, receiving the `VEST_RIGHT` NFT.
   > Note: With `fee_bps = 250`, any ask price `>= 60 ADA` produces a protocol fee `>= 1.5 ADA` natively above min-UTxO without extra buyer ADA rounding; on 6 ADA (`fee = 0.15 ADA`), MeshJS pads `treasury` output lovelace to `1.5 ADA` (`MIN_OUTPUT_ADA`) cleanly.
5. Wallet B invokes `ClaimVesting` after accrual, executing the withdraw-0 check on `vesting_claim_router` and receiving unlocked ADA directly at Wallet B.
6. Writes transaction hashes to `blueprint/e2e.preprod.json`.

## 4. Browser CIP-30 Two-Wallet Walkthrough (`just frontend`)

```bash
just frontend
```

Open `http://127.0.0.1:3000`:
1. **Wallet A** connects CIP-30 wallet -> **My Positions** -> locks 50 ADA vesting -> opens **Marketplace** -> lists `VEST_RIGHT` NFT at `40 ADA` (20% discount).
2. Switch browser wallet to **Wallet B** -> opens **Marketplace** (inspects ask ADA, discount %, implied return %, annualized APR %) -> clicks **Buy Right NFT** -> opens **Claim** -> clicks **Claim** via `vesting_claim_router` withdraw-0.
3. **Settings** tab allows inspecting `SettingsDatum` and proposing/executing/cancelling timelocked fee or treasury updates as admin.
