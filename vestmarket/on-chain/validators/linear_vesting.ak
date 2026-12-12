use aiken/collection/list
use aiken/interval
use cardano/address.{Credential}
use cardano/assets.{ada_asset_name, ada_policy_id, from_asset, from_lovelace, merge}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction, placeholder}
use vestmarket/test_helpers.{
  attacker_vkh, locker_vkh, make_input, make_output, out_ref,
  router_script_hash, script_address, script_cred, seed_tx_id, seller_vkh,
  vested_token_policy, vesting_script_hash, vk_cred,
}
use vestmarket/types.{CancelVesting, Claim, VestingDatum, VestingRedeemer}
use vestmarket/utils.{
  compute_unvested, credential_authorized, finite_lower_bound, is_ada_only,
  only_allowed_policies, resolve_own_input,
}

/// Linear vesting spending validator supporting both verification-key and
/// script (withdraw-0) beneficiaries, partial claims with immutable datum
/// preservation, and locker recovery strictly after `recovery_time`.
validator linear_vesting {
  spend(
    datum_opt: Option<VestingDatum>,
    rdmr: VestingRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    let own_input = resolve_own_input(tx.inputs, own_ref)
    expect
      if datum.vested_policy == ada_policy_id {
        datum.vested_asset_name == ada_asset_name
      } else {
        True
      }
    expect
      datum.total_amount > 0 && datum.end_time >= datum.start_time && datum.recovery_time >= datum.end_time

    when rdmr is {
      Claim { continuing_output_index } -> {
        expect credential_authorized(datum.beneficiary, tx)
        let now = finite_lower_bound(tx.validity_range)
        expect now > datum.start_time

        let current_locked =
          assets.quantity_of(
            own_input.output.value,
            datum.vested_policy,
            datum.vested_asset_name,
          )
        let unvested =
          compute_unvested(
            datum.total_amount,
            datum.start_time,
            datum.end_time,
            now,
          )
        expect current_locked > unvested

        if unvested == 0 {
          continuing_output_index == None
        } else {
          expect Some(c_idx) = continuing_output_index
          expect Some(cont_out) = list.at(tx.outputs, c_idx)
          let cont_locked =
            assets.quantity_of(
              cont_out.value,
              datum.vested_policy,
              datum.vested_asset_name,
            )
          let min_ada_preserved =
            if datum.vested_policy == ada_policy_id {
              is_ada_only(cont_out.value)
            } else {
              and {
                only_allowed_policies(cont_out.value, [datum.vested_policy]),
                assets.lovelace_of(cont_out.value) >= assets.lovelace_of(
                  own_input.output.value,
                ),
              }
            }
          and {
            cont_out.address == own_input.output.address,
            cont_out.datum == own_input.output.datum,
            cont_out.reference_script == None,
            cont_locked >= unvested,
            min_ada_preserved,
          }
        }
      }

      CancelVesting -> {
        expect credential_authorized(datum.locker, tx)
        interval.is_entirely_after(tx.validity_range, datum.recovery_time)
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const vested_name = "VEST"

fn token_vesting_datum(beneficiary: Credential) -> VestingDatum {
  VestingDatum {
    beneficiary,
    locker: vk_cred(locker_vkh),
    start_time: 1000,
    end_time: 2000,
    recovery_time: 3000,
    vested_policy: vested_token_policy,
    vested_asset_name: vested_name,
    total_amount: 1000,
  }
}

test vesting_claim_partial_and_final_vk() {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let ref1 = out_ref(seed_tx_id, 1)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let cont1_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 750))
  let cont2_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 400))

  // Claim 1 at t=1250 (25% vested -> 750 unvested)
  let tx1 =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [make_output(v_addr, cont1_val, InlineDatum(datum))],
      validity_range: interval.after(1250),
      extra_signatories: [seller_vkh],
    }

  // Claim 2 at t=1600 (60% vested -> 400 unvested)
  let tx2 =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref1, v_addr, cont1_val, InlineDatum(datum))],
      outputs: [make_output(v_addr, cont2_val, InlineDatum(datum))],
      validity_range: interval.after(1600),
      extra_signatories: [seller_vkh],
    }

  // Final claim at t=2000 (100% vested -> 0 unvested, no continuing output)
  let tx3 =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref1, v_addr, cont2_val, InlineDatum(datum))],
      validity_range: interval.after(2000),
      extra_signatories: [seller_vkh],
    }

  and {
    linear_vesting.spend(
      Some(datum),
      Claim { continuing_output_index: Some(0) },
      ref0,
      tx1,
    ),
    linear_vesting.spend(
      Some(datum),
      Claim { continuing_output_index: Some(0) },
      ref1,
      tx2,
    ),
    linear_vesting.spend(
      Some(datum),
      Claim { continuing_output_index: None },
      ref1,
      tx3,
    ),
  }
}

test vesting_claim_withdraw0_script_beneficiary() {
  let v_addr = script_address(vesting_script_hash)
  let router_cred = script_cred(router_script_hash)
  let datum = token_vesting_datum(router_cred)
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let cont_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 500))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [make_output(v_addr, cont_val, InlineDatum(datum))],
      withdrawals: [Pair(router_cred, 0)],
      validity_range: interval.after(1500),
    }
  linear_vesting.spend(
    Some(datum),
    Claim { continuing_output_index: Some(0) },
    ref0,
    tx,
  )
}

test vesting_claim_fail_missing_withdraw0() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(script_cred(router_script_hash))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      validity_range: interval.after(2000),
      extra_signatories: [seller_vkh],
    }
  linear_vesting.spend(Some(datum), Claim { continuing_output_index: None }, ref0, tx)
}

test vesting_claim_fail_before_start() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [make_output(v_addr, in0_val, InlineDatum(datum))],
      validity_range: interval.after(1000),
      extra_signatories: [seller_vkh],
    }
  linear_vesting.spend(Some(datum), Claim { continuing_output_index: Some(0) }, ref0, tx)
}

test vesting_claim_fail_overclaim_by_one() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let bad_cont = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 749))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [make_output(v_addr, bad_cont, InlineDatum(datum))],
      validity_range: interval.after(1250),
      extra_signatories: [seller_vkh],
    }
  linear_vesting.spend(Some(datum), Claim { continuing_output_index: Some(0) }, ref0, tx)
}

test vesting_claim_fail_foreign_dust() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let dusty =
    merge(
      merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 750)),
      from_asset(attacker_vkh, "DUST", 1),
    )
  let bad_out = Output { ..make_output(v_addr, dusty, InlineDatum(datum)), reference_script: None }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [bad_out],
      validity_range: interval.after(1250),
      extra_signatories: [seller_vkh],
    }
  linear_vesting.spend(Some(datum), Claim { continuing_output_index: Some(0) }, ref0, tx)
}

test vesting_claim_fail_continuing_ref_script() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let cont_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 750))
  let bad_out =
    Output {
      ..make_output(v_addr, cont_val, InlineDatum(datum)),
      reference_script: Some(vesting_script_hash),
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      outputs: [bad_out],
      validity_range: interval.after(1250),
      extra_signatories: [seller_vkh],
    }
  linear_vesting.spend(Some(datum), Claim { continuing_output_index: Some(0) }, ref0, tx)
}

test vesting_cancel_success_strictly_after_recovery() {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      validity_range: interval.after(3001),
      extra_signatories: [locker_vkh],
    }
  linear_vesting.spend(Some(datum), CancelVesting, ref0, tx)
}

test vesting_cancel_fail_at_exact_recovery_time() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      validity_range: interval.after(3000),
      extra_signatories: [locker_vkh],
    }
  linear_vesting.spend(Some(datum), CancelVesting, ref0, tx)
}

test vesting_cancel_fail_non_locker() fail {
  let v_addr = script_address(vesting_script_hash)
  let datum = token_vesting_datum(vk_cred(seller_vkh))
  let ref0 = out_ref(seed_tx_id, 0)
  let in0_val = merge(from_lovelace(2_000_000), from_asset(vested_token_policy, vested_name, 1000))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(ref0, v_addr, in0_val, InlineDatum(datum))],
      validity_range: interval.after(3500),
      extra_signatories: [attacker_vkh],
    }
  linear_vesting.spend(Some(datum), CancelVesting, ref0, tx)
}
