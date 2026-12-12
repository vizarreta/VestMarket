use aiken/collection/list
use aiken/math
use cardano/address.{Credential, Script, VerificationKey}
use cardano/assets.{
  AssetName, PolicyId, ada_asset_name, ada_policy_id, from_asset, from_lovelace,
  merge,
}
use cardano/transaction.{InlineDatum, NoDatum, Output, Transaction, placeholder}
use vestmarket/test_helpers.{
  alt_tx_id, attacker_vkh, base_address, buyer_vkh, locker_vkh, make_input,
  make_output, market_script_hash, nft_policy_a, nft_policy_b, out_ref,
  router_script_hash, script_address, script_cred, seed_tx_id, seller_stake_vkh,
  vested_token_policy, vesting_script_hash, vk_cred,
}
use vestmarket/types.{RouterRedeemer, VestingDatum, vesting_right_token_name}
use vestmarket/utils.{only_allowed_policies}

/// Withdraw-0 router authorizing `linear_vesting` claims for a specific
/// `VestingRightNFT` `(right_policy_id, right_asset_name)`.
/// Enforces that the NFT is held and spent from a signer-owned pubkey UTxO,
/// prevents multiple vesting inputs for the same router account from being
/// swept unaccounted, and ensures all released value + the NFT go to the holder.
validator vesting_claim_router(
  right_policy_id: PolicyId,
  right_asset_name: AssetName,
) {
  withdraw(rdmr: RouterRedeemer, account: Credential, tx: Transaction) {
    expect Some(holder_input) = list.at(tx.inputs, rdmr.holder_input_index)
    expect
      assets.quantity_of(
        holder_input.output.value,
        right_policy_id,
        right_asset_name,
      ) == 1
    expect VerificationKey(holder_vkh) =
      holder_input.output.address.payment_credential
    expect list.has(tx.extra_signatories, holder_vkh)

    expect Some(vesting_input) = list.at(tx.inputs, rdmr.vesting_input_index)
    expect InlineDatum(raw_v_datum) = vesting_input.output.datum
    expect v_datum: VestingDatum = raw_v_datum
    expect v_datum.beneficiary == account

    // Guard against another vesting UTxO with the same beneficiary account being
    // spent in the same tx without accounting for its released assets.
    let single_vesting_input_for_account =
      list.all(
        tx.inputs,
        fn(inp) {
          if inp.output_reference == vesting_input.output_reference || inp.output.address != vesting_input.output.address {
            True
          } else {
            when inp.output.datum is {
              InlineDatum(raw_other) -> {
                expect other_datum: VestingDatum = raw_other
                other_datum.beneficiary != account
              }
              _ -> False
            }
          }
        },
      )
    expect single_vesting_input_for_account

    let in_vested =
      assets.quantity_of(
        vesting_input.output.value,
        v_datum.vested_policy,
        v_datum.vested_asset_name,
      )
    let in_lovelace = assets.lovelace_of(vesting_input.output.value)

    let (released_vested, released_lovelace) =
      when rdmr.continuing_output_index is {
        Some(c_idx) -> {
          expect Some(cont_out) = list.at(tx.outputs, c_idx)
          expect cont_out.address == vesting_input.output.address
          expect cont_out.datum == vesting_input.output.datum
          expect cont_out.reference_script == None
          let cont_vested =
            assets.quantity_of(
              cont_out.value,
              v_datum.vested_policy,
              v_datum.vested_asset_name,
            )
          let cont_lovelace = assets.lovelace_of(cont_out.value)
          let rel_vested = in_vested - cont_vested
          let rel_lovelace =
            if v_datum.vested_policy == ada_policy_id {
              rel_vested
            } else {
              math.max(0, in_lovelace - cont_lovelace)
            }
          (rel_vested, rel_lovelace)
        }
        None -> (in_vested, in_lovelace)
      }

    expect released_vested > 0
    expect Some(payout_out) = list.at(tx.outputs, rdmr.payout_output_index)

    and {
      payout_out.address == holder_input.output.address,
      payout_out.datum == NoDatum,
      payout_out.reference_script == None,
      assets.quantity_of(payout_out.value, right_policy_id, right_asset_name) == 1,
      assets.quantity_of(
        payout_out.value,
        v_datum.vested_policy,
        v_datum.vested_asset_name,
      ) >= released_vested,
      assets.lovelace_of(payout_out.value) >= released_lovelace,
      only_allowed_policies(
        payout_out.value,
        [right_policy_id, v_datum.vested_policy],
      ),
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const vested_name = "VEST"

fn router_vesting_datum(policy: PolicyId, name: AssetName) -> VestingDatum {
  VestingDatum {
    beneficiary: script_cred(router_script_hash),
    locker: vk_cred(locker_vkh),
    start_time: 1000,
    end_time: 2000,
    recovery_time: 3000,
    vested_policy: policy,
    vested_asset_name: name,
    total_amount: 1000,
  }
}

test router_partial_claim_and_composability_success() {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let v_cont_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 750))
  let payout_val = merge(nft_val, from_asset(vested_token_policy, vested_name, 250))

  // Extra unrelated inputs/outputs verify composability (Invariant 6) and index hints (Invariant 7)
  let extra_in = make_input(out_ref(alt_tx_id, 9), holder_addr, from_lovelace(5_000_000), NoDatum)
  let holder_in = make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum)
  let v_in = make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum))
  let extra_out = make_output(holder_addr, from_lovelace(4_500_000), NoDatum)
  let cont_out = make_output(v_addr, v_cont_val, InlineDatum(datum))
  let payout_out = make_output(holder_addr, payout_val, NoDatum)

  let tx =
    Transaction {
      ..placeholder,
      inputs: [extra_in, holder_in, v_in],
      outputs: [extra_out, cont_out, payout_out],
      extra_signatories: [buyer_vkh, attacker_vkh],
    }

  let rdmr =
    RouterRedeemer {
      holder_input_index: 1,
      vesting_input_index: 2,
      payout_output_index: 2,
      continuing_output_index: Some(1),
    }

  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    rdmr,
    Script(router_script_hash),
    tx,
  )
}

test router_full_claim_ada_vesting_success() {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = VestingDatum {
    ..router_vesting_datum(ada_policy_id, ada_asset_name),
    total_amount: 50_000_000,
  }
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = from_lovelace(50_000_000)
  let payout_val = merge(from_lovelace(51_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))

  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(holder_addr, payout_val, NoDatum)],
      extra_signatories: [buyer_vkh],
    }

  let rdmr =
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    }

  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    rdmr,
    Script(router_script_hash),
    tx,
  )
}

test router_fail_without_nft() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  // Wrong policy NFT (policy B instead of A)
  let fake_nft = merge(from_lovelace(2_000_000), from_asset(nft_policy_b, vesting_right_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, fake_nft, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(holder_addr, merge(fake_nft, from_asset(vested_token_policy, vested_name, 1000)), NoDatum)],
      extra_signatories: [buyer_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_nft_at_script_address() fail {
  let market_addr = script_address(market_script_hash)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), market_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(market_addr, merge(nft_val, from_asset(vested_token_policy, vested_name, 1000)), NoDatum)],
      extra_signatories: [attacker_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_divert_claimed_tokens() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let attacker_addr = base_address(attacker_vkh, attacker_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let v_cont_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 750))
  // Only 200 goes to holder; 50 diverted to attacker -> MUST FAIL
  let payout_val = merge(nft_val, from_asset(vested_token_policy, vested_name, 200))
  let diverted_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 50))

  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [
        make_output(v_addr, v_cont_val, InlineDatum(datum)),
        make_output(holder_addr, payout_val, NoDatum),
        make_output(attacker_addr, diverted_val, NoDatum),
      ],
      extra_signatories: [buyer_vkh],
    }

  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 1,
      continuing_output_index: Some(0),
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_divert_to_wrong_staking_credential() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let wrong_stake_addr = base_address(buyer_vkh, seller_stake_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let payout_val = merge(nft_val, from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(wrong_stake_addr, payout_val, NoDatum)],
      extra_signatories: [buyer_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_payout_with_reference_script() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let payout_val = merge(nft_val, from_asset(vested_token_policy, vested_name, 1000))
  let bad_out = Output { ..make_output(holder_addr, payout_val, NoDatum), reference_script: Some(router_script_hash) }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [bad_out],
      extra_signatories: [buyer_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_second_vesting_input_for_same_account() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let payout_val = merge(nft_val, from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
        make_input(out_ref(alt_tx_id, 2), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(holder_addr, payout_val, NoDatum)],
      extra_signatories: [buyer_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}

test router_fail_payout_with_foreign_dust_token() fail {
  let holder_addr = base_address(buyer_vkh, buyer_vkh)
  let v_addr = script_address(vesting_script_hash)
  let datum = router_vesting_datum(vested_token_policy, vested_name)
  let nft_val = merge(from_lovelace(2_000_000), from_asset(nft_policy_a, vesting_right_token_name, 1))
  let v_in_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let payout_val =
    merge(
      merge(nft_val, from_asset(vested_token_policy, vested_name, 1000)),
      from_asset(attacker_vkh, "DUST", 1),
    )
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        make_input(out_ref(seed_tx_id, 0), holder_addr, nft_val, NoDatum),
        make_input(out_ref(seed_tx_id, 1), v_addr, v_in_val, InlineDatum(datum)),
      ],
      outputs: [make_output(holder_addr, payout_val, NoDatum)],
      extra_signatories: [buyer_vkh],
    }
  vesting_claim_router.withdraw(
    nft_policy_a,
    vesting_right_token_name,
    RouterRedeemer {
      holder_input_index: 0,
      vesting_input_index: 1,
      payout_output_index: 0,
      continuing_output_index: None,
    },
    Script(router_script_hash),
    tx,
  )
}
