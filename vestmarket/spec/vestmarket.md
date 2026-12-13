# VestMarket Protocol Specification

VestMarket is an OTC secondary market for Cardano linear vesting positions. A holder of an unvested or partially vested linear vesting schedule can sell the remaining claim rights for ADA at a discount without touching spot token liquidity.

## Actors

Credential checks delegate to ContractsLibrary Aiken's `authorization.is_authorized`.
A withdrawal proves script participation. The authorizing script must validate
every action relying on it, including when multiple inputs share a credential.
The datum and redeemer interfaces are unchanged.

| Actor | Role |
|---|---|
| **Locker (Grantor)** | Locks ADA or native tokens into `linear_vesting` with a schedule and recovery deadline. Can cancel only strictly after `recovery_time`. |
| **Holder (Initial Beneficiary / Buyer)** | Holds the transferable `VestingRightNFT` in a payment-key address and claims vested funds via `vesting_claim_router`. |
| **Seller** | Current `VestingRightNFT` holder who lists the NFT on `vesting_market` for an exact rational ADA price (`price_num / price_den`), and can cancel at any time. |
| **Buyer** | Purchases a listed `VestingRightNFT` by paying the seller (minus protocol fee) and the protocol treasury in ADA. |
| **Protocol Admin** | Proposes and executes `Settings` updates (`fee_bps`, `treasury`, `admin`, `update_delay_ms`) subject to an on-chain timelock delay. |

## Assets

- **Vested Asset**: Either ADA (`policy_id = #""`, `asset_name = #""`) or a Cardano native token (`policy_id`, `asset_name`) locked in `linear_vesting`.
- **VestingRightNFT**: A unique NFT minted by the one-shot policy `vesting_right_nft(seed_utxo)` with asset name `"VEST_RIGHT"` (`#"564553545f5249474854"`). Exactly 1 token exists per `seed_utxo`.
- **Settings Thread Token**: A unique singleton token minted by `settings(seed_utxo)` with asset name `"SETTINGS"` (`#"53455454494e4753"`), permanently locked at the `settings` script address to authenticate the active `SettingsDatum` reference input.

## Validators & Data Types

### 1. `settings` (Mint + Spend, parameterized by `seed_utxo: OutputReference`)

Authenticates and governs global protocol settings.

```aiken
pub type PendingSettingsUpdate {
  new_fee_bps: Int,
  new_treasury: Address,
  new_admin: Credential,
  new_delay_ms: Int,
  effective_after: Int,
}

pub type SettingsDatum {
  fee_bps: Int,                       // 0 ..= 1000 (max 10%)
  treasury: Address,
  admin: Credential,
  update_delay_ms: Int,               // >= 0
  pending_update: Option<PendingSettingsUpdate>,
}

pub type SettingsRedeemer {
  ProposeUpdate {
    new_fee_bps: Int,
    new_treasury: Address,
    new_admin: Credential,
    new_delay_ms: Int,
    continuing_output_index: Int,
  }
  ExecuteUpdate { continuing_output_index: Int }
  CancelUpdate { continuing_output_index: Int }
}
```

Rules:
- **`mint`**: Requires spending `seed_utxo`, minting `+1` `"SETTINGS"` token under own `policy_id`, and locking that single token at own script address with a valid `SettingsDatum` (`0 <= fee_bps <= 1000`, `update_delay_ms >= 0`, `pending_update == None`, `reference_script == None`, only ADA + `"SETTINGS"` token).
- **`spend`**:
  - Always preserves the `"SETTINGS"` thread token at own script address with `reference_script == None` and no foreign tokens.
  - `ProposeUpdate`: Authorized by `datum.admin`; requires `datum.pending_update == None`; validates `0 <= new_fee_bps <= 1000` and `new_delay_ms >= 0`; requires finite validity `upper_bound` and sets `effective_after = upper_bound + datum.update_delay_ms` (prevents backdating the timelock).
  - `ExecuteUpdate`: Authorized by `datum.admin`; requires `Some(pending) = datum.pending_update` and `interval.is_entirely_after(tx.validity_range, pending.effective_after)`; updates settings and clears `pending_update = None`.
  - `CancelUpdate`: Authorized by `datum.admin`; requires `Some(_) = datum.pending_update`; keeps current settings and clears `pending_update = None`.

### 2. `vesting_right_nft` (Mint, parameterized by `seed_utxo: OutputReference`)

One-shot minting policy for the transferable claim right.

- Redeemer: `NftAction = MintNft | BurnNft`.
- `MintNft`: `seed_utxo` must be spent in `tx.inputs`, and mint under own `policy_id` is exactly `[Pair("VEST_RIGHT", 1)]`.
- `BurnNft`: mint under own `policy_id` is exactly `[Pair("VEST_RIGHT", -1)]`.

### 3. `linear_vesting` (Spend, unparameterized)

Time-locked linear vesting vault supporting pubkey or script (`withdraw-0`) beneficiaries.

```aiken
pub type VestingDatum {
  beneficiary: Credential,     // For VestMarket: Script(hash(vesting_claim_router))
  locker: Credential,
  start_time: Int,             // POSIX ms
  end_time: Int,               // POSIX ms (>= start_time)
  recovery_time: Int,          // POSIX ms (>= end_time)
  vested_policy: PolicyId,     // #"" for ADA
  vested_asset_name: AssetName,// #"" for ADA
  total_amount: Int,           // > 0
}

pub type VestingRedeemer {
  Claim { continuing_output_index: Option<Int> }
  CancelVesting
}
```

Rules:
- **`Claim`**:
  - `beneficiary` must authorize: signature in `extra_signatories` if `VerificationKey`, or presence in `tx.withdrawals` if `Script` (`withdraw-0`).
  - Finite `lower_bound` yields `now = if is_inclusive { t } else { t + 1 }`. Requires `now > start_time`.
  - If `now >= end_time`: `unvested = 0`; entire UTxO may be claimed without a continuing output.
  - If `start_time < now < end_time`:
    - `duration = end_time - start_time`, `remaining = end_time - now`.
    - `unvested = (total_amount * remaining + duration - 1) / duration` (ceiling rounding on unvested remainder so over-claiming is impossible).
    - Requires `current_locked > unvested` (must release at least 1 unit) and a continuing output at `own_input.output.address` with identical `datum`, `reference_script == None`, no foreign tokens, `vested_asset >= unvested`, and preserved min-ADA (`lovelace >= input_lovelace` for token vesting).
- **`CancelVesting`**:
  - `locker` must authorize (`extra_signatories` or `withdrawals`).
  - Requires `interval.is_entirely_after(tx.validity_range, datum.recovery_time)` (strictly after `recovery_time`).

### 4. `vesting_claim_router` (Withdraw, parameterized by `(right_policy_id: PolicyId, right_asset_name: AssetName)`)

Withdraw-0 router binding a specific `VestingRightNFT` 1-to-1 to a `linear_vesting` position (`beneficiary == Script(own_router_hash)`).

The lock transaction registers the position-specific router reward account
using a stake registration certificate. Even a zero withdrawal requires that
account to exist. The locker funds the ledger deposit in addition to the
vesting amount. This version does not reclaim that deposit on final claim.

```aiken
pub type RouterRedeemer {
  holder_input_index: Int,
  vesting_input_index: Int,
  payout_output_index: Int,
  continuing_output_index: Option<Int>,
}
```

Rules:
- `holder_input = list.at(tx.inputs, holder_input_index)` holds `1` of `(right_policy_id, right_asset_name)`, has a `VerificationKey(holder_vkh)` payment credential, and `holder_vkh` is in `tx.extra_signatories`. (Spending from a `vesting_market` listing directly in a claim tx is therefore impossible.)
- `vesting_input = list.at(tx.inputs, vesting_input_index)` holds an `InlineDatum` decoding to `VestingDatum` with `beneficiary == account`.
- **Single-position guard**: No other input in `tx.inputs` from `vesting_input.output.address` carries `beneficiary == account`, preventing an attacker from sweeping a second vesting UTxO in the same tx without accounting for its released value.
- Computes `released_vested` and `released_lovelace` by subtracting the continuing output (when `continuing_output_index` is `Some`) from `vesting_input.output.value`.
- `payout_output = list.at(tx.outputs, payout_output_index)` must satisfy:
  - `payout_output.address == holder_input.output.address` (exact full address match).
  - `payout_output.reference_script == None` and `payout_output.datum == NoDatum`.
  - Contains `1` of `(right_policy_id, right_asset_name)`, `>= released_vested` of the vested asset, `>= released_lovelace` of ADA, and no foreign policies.

### 5. `vesting_market` (Spend, parameterized by `(settings_policy_id: PolicyId, settings_asset_name: AssetName)`)

Escrow validator for fixed-price OTC listings of `VestingRightNFT` tokens.

```aiken
pub type ListingDatum {
  seller: Address,
  nft_policy: PolicyId,
  nft_asset_name: AssetName,
  price_num: Int,               // > 0
  price_den: Int,               // > 0
  vesting_utxo: OutputReference,
}

pub type MarketRedeemer {
  Buy {
    settings_ref_index: Int,
    seller_output_index: Int,
    treasury_output_index: Option<Int>,
  }
  CancelListing
}
```

Rules:
- **`Buy`**:
  - Own input must hold `1` of `(datum.nft_policy, datum.nft_asset_name)`.
  - `datum.price_num > 0` and `datum.price_den > 0`.
  - Exact ceiling price in lovelace: `price = (datum.price_num + datum.price_den - 1) / datum.price_den` (`price > 0`, never rounds down against the seller).
  - Settings reference input at `settings_ref_index` must hold `1` of `(settings_policy_id, settings_asset_name)` and an `InlineDatum` decoding to `SettingsDatum` with `0 <= fee_bps <= 1000`.
  - `fee = price * settings.fee_bps / 10000` (`floor`).
  - `seller_payout = price - fee`.
  - `seller_output = list.at(tx.outputs, seller_output_index)` must satisfy:
    - `seller_output.address == datum.seller` (exact full address match).
    - `seller_output.datum == InlineDatum(own_output_reference)` (anti-double-satisfaction tag).
    - `seller_output.reference_script == None`.
    - Only ADA in `seller_output.value` (no foreign tokens), with `lovelace >= seller_payout`.
  - If `fee > 0`: `treasury_output_index` must be `Some(t_idx)`, and `treasury_output = list.at(tx.outputs, t_idx)` must satisfy:
    - `treasury_output.address == settings.treasury`.
    - `treasury_output.datum == InlineDatum(own_output_reference)` (prevents double-satisfaction across treasury fee outputs).
    - `treasury_output.reference_script == None`.
    - Only ADA in `treasury_output.value` (no foreign tokens), with `lovelace >= fee`.
- **`CancelListing`**:
  - Only requires authorization by `datum.seller.payment_credential` (`extra_signatories` or `withdrawals`).
  - Does not inspect `reference_inputs` (independent of `Settings`).

## Security Invariants

1. **Anti-double satisfaction**: Both seller payment output and (when `fee > 0`) treasury fee output carry `InlineDatum(own_output_reference)`. Spending N listings in one transaction requires N distinct tagged outputs.
2. **Full seller address equality**: `seller_output.address == datum.seller` checks both payment and staking credentials.
3. **Exact rational pricing**: `price_num > 0 && price_den > 0`; ceiling division `(price_num + price_den - 1) / price_den` ensures the seller never receives less than their rational price due to truncation.
4. **Clean outputs (anti-dust / anti-reference-script bloat)**: All payment, treasury, payout, and continuation outputs enforce `reference_script == None` and reject foreign token policies.
5. **Independent cancellation**: `MarketRedeemer::CancelListing` checks only the seller credential and never requires the `Settings` reference input.
6. **Composability**: Validators never constrain `list.length(tx.inputs)`, `list.length(tx.outputs)`, `list.length(tx.extra_signatories)`, or total tx value.
7. **Index hints only**: Every integer index in redeemers is resolved via `list.at` and all required properties are re-verified on the resolved input/output.
8. **Strict claim routing**: `vesting_claim_router` requires the NFT to be spent from a signer-owned pubkey UTxO and enforces that the NFT plus all net released tokens and ADA arrive at that same holder address.
9. **Protocol fee enforcement**: `fee = floor(price * fee_bps / 10000)` is derived exclusively from the singleton-authenticated `Settings` reference input and paid to `settings.treasury`.

## Brief Threat Model

- **Double satisfaction across simultaneous buys**: Mitigated by tagging seller and treasury outputs with `InlineDatum(own_output_reference)`.
- **Claim diversion / fee-less sweep**: Mitigated by `vesting_claim_router` requiring `holder_vkh` signature, single vesting input per `account`, and verifying net released value arrives at `holder_input.output.address`.
- **Fake Settings spoofing**: Mitigated by requiring the singleton thread token `(settings_policy_id, "SETTINGS")` in `settings_ref_index`, which can only be minted once and never leaves the `settings` script.
- **Unvested early claim or premature locker cancel**: Mitigated by finite `lower_bound` checks in `linear_vesting`, ceiling rounding on `unvested`, and `interval.is_entirely_after(tx.validity_range, recovery_time)` on cancel.
- **Admin instant fee rug**: Mitigated by `MAX_FEE_BPS = 1000` (10% cap) and timelocked `ProposeUpdate` anchored to the tx validity upper bound + `update_delay_ms`.
