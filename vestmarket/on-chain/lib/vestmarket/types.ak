use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}

/// Maximum protocol fee allowed by Settings (1000 bps = 10.00%).
pub const max_fee_bps: Int = 1000

/// Basis points denominator (100% = 10,000 bps).
pub const bps_denominator: Int = 10_000

/// Token name for the singleton Settings thread token.
pub const settings_token_name: AssetName = "SETTINGS"

/// Token name for each one-shot VestingRightNFT.
pub const vesting_right_token_name: AssetName = "VEST_RIGHT"

/// Pending timelocked Settings update proposal.
pub type PendingSettingsUpdate {
  new_fee_bps: Int,
  new_treasury: Address,
  new_admin: Credential,
  new_delay_ms: Int,
  effective_after: Int,
}

/// Global protocol configuration authenticated by the singleton Settings token.
pub type SettingsDatum {
  fee_bps: Int,
  treasury: Address,
  admin: Credential,
  update_delay_ms: Int,
  pending_update: Option<PendingSettingsUpdate>,
}

/// Actions permitted on the Settings UTxO.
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

/// Minting / burning actions for one-shot tokens (`settings`, `vesting_right_nft`).
pub type NftAction {
  MintNft
  BurnNft
}

/// Schedule and authorization datum locked inside `linear_vesting`.
pub type VestingDatum {
  beneficiary: Credential,
  locker: Credential,
  start_time: Int,
  end_time: Int,
  recovery_time: Int,
  vested_policy: PolicyId,
  vested_asset_name: AssetName,
  total_amount: Int,
}

/// Actions permitted on a `linear_vesting` UTxO.
pub type VestingRedeemer {
  Claim { continuing_output_index: Option<Int> }
  CancelVesting
}

/// Redeemer for the `vesting_claim_router` withdraw-0 script.
pub type RouterRedeemer {
  holder_input_index: Int,
  vesting_input_index: Int,
  payout_output_index: Int,
  continuing_output_index: Option<Int>,
}

/// Listing datum locked with a `VestingRightNFT` inside `vesting_market`.
pub type ListingDatum {
  seller: Address,
  nft_policy: PolicyId,
  nft_asset_name: AssetName,
  price_num: Int,
  price_den: Int,
  vesting_utxo: OutputReference,
}

/// Actions permitted on a `vesting_market` listing UTxO.
pub type MarketRedeemer {
  Buy {
    settings_ref_index: Int,
    seller_output_index: Int,
    treasury_output_index: Option<Int>,
  }
  CancelListing
}

/// Helper alias for test fixtures.
pub type Signer =
  VerificationKeyHash
