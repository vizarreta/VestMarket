use aiken/collection/list
use cardano/assets.{AssetName, PolicyId, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use vestmarket/test_helpers.{
  admin_vkh, alt_tx_id, attacker_vkh, base_address, buyer_vkh, make_input,
  make_output, market_script_hash, nft_policy_a, nft_policy_b, out_ref,
  script_address, seed_tx_id, seller_stake_vkh, seller_vkh, settings_policy,
  treasury_vkh, vk_cred,
}
use vestmarket/types.{
  Buy, CancelListing, ListingDatum, MarketRedeemer, SettingsDatum,
  settings_token_name, vesting_right_token_name,
}
use vestmarket/utils.{
  ceil_div, compute_fee, credential_authorized, is_valid_tagged_ada_payout,
  resolve_own_input,
}

/// Secondary OTC listing validator locking a `VestingRightNFT`.
/// Enforces exact fractional pricing rounded in favor of the seller, protocol
/// fee authenticated via Settings reference input, anti-double-satisfaction
/// inline datum tagging, full seller address equality, and independent cancel.
validator vesting_market(
  settings_policy_id: PolicyId,
  settings_asset_name: AssetName,
) {
  spend(
    datum_opt: Option<ListingDatum>,
    rdmr: MarketRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt

    when rdmr is {
      CancelListing -> credential_authorized(datum.seller.payment_credential, tx)

      Buy { settings_ref_index, seller_output_index, treasury_output_index } -> {
        let own_input = resolve_own_input(tx.inputs, own_ref)
        expect
          assets.quantity_of(
            own_input.output.value,
            datum.nft_policy,
            datum.nft_asset_name,
          ) == 1

        let price = ceil_div(datum.price_num, datum.price_den)

        expect Some(settings_ref) =
          list.at(tx.reference_inputs, settings_ref_index)
        expect
          assets.quantity_of(
            settings_ref.output.value,
            settings_policy_id,
            settings_asset_name,
          ) == 1
        expect InlineDatum(raw_settings) = settings_ref.output.datum
        expect settings: SettingsDatum = raw_settings

        let fee = compute_fee(price, settings.fee_bps)
        let seller_payout = price - fee

        expect Some(seller_out) = list.at(tx.outputs, seller_output_index)
        expect
          is_valid_tagged_ada_payout(
            seller_out,
            datum.seller,
            own_ref,
            seller_payout,
          )

        if fee > 0 {
          expect Some(t_idx) = treasury_output_index
          expect t_idx != seller_output_index
          expect Some(treasury_out) = list.at(tx.outputs, t_idx)
          is_valid_tagged_ada_payout(
            treasury_out,
            settings.treasury,
            own_ref,
            fee,
          )
        } else {
          True
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

fn sample_settings_datum(fee_bps: Int) -> SettingsDatum {
  SettingsDatum {
    fee_bps,
    treasury: base_address(treasury_vkh, treasury_vkh),
    admin: vk_cred(admin_vkh),
    update_delay_ms: 60_000,
    pending_update: None,
  }
}

fn sample_listing(
  price_num: Int,
  price_den: Int,
  nft_policy: PolicyId,
) -> ListingDatum {
  ListingDatum {
    seller: base_address(seller_vkh, seller_stake_vkh),
    nft_policy,
    nft_asset_name: vesting_right_token_name,
    price_num,
    price_den,
    vesting_utxo: out_ref(alt_tx_id, 0),
  }
}

fn settings_ref_input(fee_bps: Int, authentic: Bool) -> Input {
  let s_addr = script_address(settings_policy)
  let s_val =
    if authentic {
      merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
    } else {
      from_lovelace(2_000_000)
    }
  make_input(
    out_ref(alt_tx_id, 5),
    s_addr,
    s_val,
    InlineDatum(sample_settings_datum(fee_bps)),
  )
}

test market_buy_success_fractional_and_composable() {
  // price_num / price_den = 200_000_001 / 2 -> ceil = 100_000_001
  // fee = floor(100_000_001 * 250 / 10000) = 2_500_000
  // seller_payout = 97_500_001
  let listing = sample_listing(200_000_001, 2, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let buyer_addr = base_address(buyer_vkh, buyer_vkh)
  let treasury_addr = base_address(treasury_vkh, treasury_vkh)

  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 9), buyer_addr, from_lovelace(120_000_000), NoDatum),
        make_input(own, market_addr, listing_val, InlineDatum(listing)),
      ],
      reference_inputs: [
        make_input(out_ref(alt_tx_id, 1), buyer_addr, from_lovelace(2_000_000), NoDatum),
        settings_ref_input(250, True),
      ],
      outputs: [
        make_output(buyer_addr, listing_val, NoDatum),
        make_output(listing.seller, from_lovelace(97_500_001), InlineDatum(own)),
        make_output(treasury_addr, from_lovelace(2_500_000), InlineDatum(own)),
      ],
      extra_signatories: [buyer_vkh, attacker_vkh],
    }

  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 1,
      seller_output_index: 1,
      treasury_output_index: Some(2),
    },
    own,
    tx,
  )
}

test market_buy_success_zero_fee() {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing.seller, from_lovelace(10_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

// Invariant 1: Anti-double-satisfaction
test market_buy_fail_double_satisfaction() fail {
  let listing_a = sample_listing(10_000_000, 1, nft_policy_a)
  let listing_b = sample_listing(10_000_000, 1, nft_policy_b)
  let own_a = out_ref(seed_tx_id, 0)
  let own_b = out_ref(seed_tx_id, 1)
  let market_addr = script_address(market_script_hash)
  let val_a = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let val_b = merge(from_lovelace(2_000_000), from_asset(nft_policy_b, vesting_right_token_name, 1))

  // Only ONE seller output tagged with own_a -> spending own_b must fail!
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(own_a, market_addr, val_a, InlineDatum(listing_a)),
        make_input(own_b, market_addr, val_b, InlineDatum(listing_b)),
      ],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing_a.seller, from_lovelace(10_000_000), InlineDatum(own_a))],
    }

  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing_b),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own_b,
    tx,
  )
}

// Invariant 1+9: Seller == treasury cannot reuse the same output index for both payout and fee
test market_buy_fail_reused_seller_and_treasury_output_index() fail {
  let same_addr = base_address(treasury_vkh, treasury_vkh)
  let listing = ListingDatum { ..sample_listing(10_000_000, 1, nft_policy_a), seller: same_addr }
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(250, True)],
      outputs: [make_output(same_addr, from_lovelace(9_750_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: Some(0),
    },
    own,
    tx,
  )
}

// Invariant 2: Exact full seller address including staking credential
test market_buy_fail_wrong_seller_staking_credential() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let hijacked_stake = base_address(seller_vkh, attacker_vkh)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(hijacked_stake, from_lovelace(10_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

// Invariant 3: Reject non-positive rational price
test market_buy_fail_non_positive_price() fail {
  let listing = sample_listing(0, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing.seller, from_lovelace(2_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

// Invariant 3: Rounding must not hurt seller (10_000_001 / 2 -> ceil 5_000_001, paying 5_000_000 fails)
test market_buy_fail_rounding_down_against_seller() fail {
  let listing = sample_listing(10_000_001, 2, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing.seller, from_lovelace(5_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

// Invariant 4: Seller output must not contain reference_script or foreign tokens
test market_buy_fail_seller_output_foreign_token() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let dusty_val = merge(from_lovelace(10_000_000), from_asset(attacker_vkh, "JUNK", 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing.seller, dusty_val, InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

test market_buy_fail_treasury_output_ref_script() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let treasury_addr = base_address(treasury_vkh, treasury_vkh)
  let bad_treasury =
    Output {
      ..make_output(treasury_addr, from_lovelace(250_000), InlineDatum(own)),
      reference_script: Some(settings_policy),
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(250, True)],
      outputs: [
        make_output(listing.seller, from_lovelace(9_750_000), InlineDatum(own)),
        bad_treasury,
      ],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: Some(1),
    },
    own,
    tx,
  )
}

// Invariant 9: Unauthenticated Settings reference input (missing thread token) must fail
test market_buy_fail_fake_settings_ref() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, False)],
      outputs: [make_output(listing.seller, from_lovelace(10_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}

// Invariant 9: Underpaid fee fails
test market_buy_fail_underpaid_treasury_fee() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let treasury_addr = base_address(treasury_vkh, treasury_vkh)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(250, True)],
      outputs: [
        make_output(listing.seller, from_lovelace(9_750_000), InlineDatum(own)),
        make_output(treasury_addr, from_lovelace(249_999), InlineDatum(own)),
      ],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 0,
      treasury_output_index: Some(1),
    },
    own,
    tx,
  )
}

// Invariant 5: Cancel requires only seller signature and ignores Settings reference inputs
test market_cancel_success_without_settings_ref() {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let tx =
    Transaction {
      ..placeholder,
      reference_inputs: [],
      extra_signatories: [seller_vkh],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    CancelListing,
    own,
    tx,
  )
}

test market_cancel_fail_non_seller() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let tx =
    Transaction {
      ..placeholder,
      extra_signatories: [attacker_vkh],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    CancelListing,
    own,
    tx,
  )
}

// Invariant 7: Bad redeemer index hint must fail safely
test market_buy_fail_out_of_bounds_hint() fail {
  let listing = sample_listing(10_000_000, 1, nft_policy_a)
  let own = out_ref(seed_tx_id, 0)
  let market_addr = script_address(market_script_hash)
  let listing_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, market_addr, listing_val, InlineDatum(listing))],
      reference_inputs: [settings_ref_input(0, True)],
      outputs: [make_output(listing.seller, from_lovelace(10_000_000), InlineDatum(own))],
    }
  vesting_market.spend(
    settings_policy,
    settings_token_name,
    Some(listing),
    Buy {
      settings_ref_index: 0,
      seller_output_index: 5,
      treasury_output_index: None,
    },
    own,
    tx,
  )
}
