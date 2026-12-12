use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use cardano/address.{Address, Script}
use cardano/assets.{PolicyId, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use vestmarket/test_helpers.{
  admin_vkh, attacker_vkh, base_address, make_input, make_output, out_ref,
  script_address, seed_tx_id, settings_policy, treasury_vkh, vk_cred,
}
use vestmarket/types.{
  CancelUpdate, ExecuteUpdate, MintNft, NftAction, PendingSettingsUpdate,
  ProposeUpdate, SettingsDatum, SettingsRedeemer, max_fee_bps,
  settings_token_name,
}
use vestmarket/utils.{
  credential_authorized, finite_upper_bound, is_single_mint,
  only_allowed_policies, resolve_own_input,
}

fn is_valid_settings_fields(fee_bps: Int, delay_ms: Int) -> Bool {
  fee_bps >= 0 && fee_bps <= max_fee_bps && delay_ms >= 0
}

fn validate_settings_output(
  out: Output,
  own_policy: PolicyId,
  expected_addr: Address,
) -> SettingsDatum {
  expect out.address == expected_addr
  expect out.reference_script == None
  expect assets.quantity_of(out.value, own_policy, settings_token_name) == 1
  expect only_allowed_policies(out.value, [own_policy])
  expect InlineDatum(raw_datum) = out.datum
  expect decoded: SettingsDatum = raw_datum
  decoded
}

/// Protocol settings validator (mint + spend) authenticated by a one-shot
/// singleton thread token. Updates to fee_bps, treasury, admin, or delay
/// require a timelocked proposal anchored to the tx validity upper bound.
validator settings(seed_utxo: OutputReference) {
  mint(_rdmr: NftAction, policy_id: PolicyId, tx: Transaction) {
    let expected_addr = address.from_script(policy_id)
    expect Some(_seed_spent) =
      list.find(tx.inputs, fn(i) { i.output_reference == seed_utxo })
    expect is_single_mint(tx.mint, policy_id, settings_token_name, 1)
    expect Some(settings_out) =
      list.find(
        tx.outputs,
        fn(o) {
          o.address.payment_credential == Script(policy_id) && assets.quantity_of(
            o.value,
            policy_id,
            settings_token_name,
          ) == 1
        },
      )
    let datum = validate_settings_output(settings_out, policy_id, expected_addr)
    and {
      is_valid_settings_fields(datum.fee_bps, datum.update_delay_ms),
      datum.pending_update == None,
    }
  }

  spend(
    datum_opt: Option<SettingsDatum>,
    rdmr: SettingsRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    let own_input = resolve_own_input(tx.inputs, own_ref)
    expect Script(own_policy) = own_input.output.address.payment_credential
    expect
      assets.quantity_of(own_input.output.value, own_policy, settings_token_name) == 1
    expect credential_authorized(datum.admin, tx)

    when rdmr is {
      ProposeUpdate {
        new_fee_bps,
        new_treasury,
        new_admin,
        new_delay_ms,
        continuing_output_index,
      } -> {
        expect datum.pending_update == None
        expect is_valid_settings_fields(new_fee_bps, new_delay_ms)
        let upper = finite_upper_bound(tx.validity_range.upper_bound)
        expect Some(cont_out) = list.at(tx.outputs, continuing_output_index)
        let next_datum =
          validate_settings_output(
            cont_out,
            own_policy,
            own_input.output.address,
          )
        let expected_pending =
          PendingSettingsUpdate {
            new_fee_bps,
            new_treasury,
            new_admin,
            new_delay_ms,
            effective_after: upper + datum.update_delay_ms,
          }
        next_datum == SettingsDatum {
          ..datum,
          pending_update: Some(expected_pending),
        }
      }

      ExecuteUpdate { continuing_output_index } -> {
        expect Some(pending) = datum.pending_update
        expect interval.is_entirely_after(tx.validity_range, pending.effective_after)
        expect is_valid_settings_fields(pending.new_fee_bps, pending.new_delay_ms)
        expect Some(cont_out) = list.at(tx.outputs, continuing_output_index)
        let next_datum =
          validate_settings_output(
            cont_out,
            own_policy,
            own_input.output.address,
          )
        next_datum == SettingsDatum {
          fee_bps: pending.new_fee_bps,
          treasury: pending.new_treasury,
          admin: pending.new_admin,
          update_delay_ms: pending.new_delay_ms,
          pending_update: None,
        }
      }

      CancelUpdate { continuing_output_index } -> {
        expect Some(_) = datum.pending_update
        expect Some(cont_out) = list.at(tx.outputs, continuing_output_index)
        let next_datum =
          validate_settings_output(
            cont_out,
            own_policy,
            own_input.output.address,
          )
        next_datum == SettingsDatum { ..datum, pending_update: None }
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const test_ref_script: Option<ScriptHash> = Some(settings_policy)

fn sample_settings(pending: Option<PendingSettingsUpdate>) -> SettingsDatum {
  SettingsDatum {
    fee_bps: 250,
    treasury: base_address(treasury_vkh, treasury_vkh),
    admin: vk_cred(admin_vkh),
    update_delay_ms: 60_000,
    pending_update: pending,
  }
}

test settings_mint_success() {
  let seed = out_ref(seed_tx_id, 0)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(seed, base_address(admin_vkh, admin_vkh), from_lovelace(5_000_000), NoDatum)],
      outputs: [make_output(s_addr, s_val, InlineDatum(sample_settings(None)))],
      mint: from_asset(settings_policy, settings_token_name, 1),
    }
  settings.mint(seed, MintNft, settings_policy, tx)
}

test settings_mint_fail_without_seed() fail {
  let seed = out_ref(seed_tx_id, 0)
  let wrong_seed = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(wrong_seed, base_address(admin_vkh, admin_vkh), from_lovelace(5_000_000), NoDatum)],
      outputs: [make_output(s_addr, s_val, InlineDatum(sample_settings(None)))],
      mint: from_asset(settings_policy, settings_token_name, 1),
    }
  settings.mint(seed, MintNft, settings_policy, tx)
}

test settings_mint_fail_fee_above_cap() fail {
  let seed = out_ref(seed_tx_id, 0)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let bad = SettingsDatum { ..sample_settings(None), fee_bps: 1001 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(seed, base_address(admin_vkh, admin_vkh), from_lovelace(5_000_000), NoDatum)],
      outputs: [make_output(s_addr, s_val, InlineDatum(bad))],
      mint: from_asset(settings_policy, settings_token_name, 1),
    }
  settings.mint(seed, MintNft, settings_policy, tx)
}

test settings_propose_and_execute_success() {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let d0 = sample_settings(None)
  let new_treasury = base_address(treasury_vkh, admin_vkh)
  let pending =
    PendingSettingsUpdate {
      new_fee_bps: 300,
      new_treasury,
      new_admin: vk_cred(admin_vkh),
      new_delay_ms: 120_000,
      effective_after: 1_000_000 + 60_000,
    }
  let d1 = SettingsDatum { ..d0, pending_update: Some(pending) }
  let propose_tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d0))],
      outputs: [make_output(s_addr, s_val, InlineDatum(d1))],
      validity_range: interval.between(900_000, 1_000_000),
      extra_signatories: [admin_vkh],
    }
  let execute_tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d1))],
      outputs: [
        make_output(
          s_addr,
          s_val,
          InlineDatum(
            SettingsDatum {
              fee_bps: 300,
              treasury: new_treasury,
              admin: vk_cred(admin_vkh),
              update_delay_ms: 120_000,
              pending_update: None,
            },
          ),
        ),
      ],
      validity_range: interval.after(1_060_001),
      extra_signatories: [admin_vkh],
    }
  and {
    settings.spend(
      seed,
      Some(d0),
      ProposeUpdate {
        new_fee_bps: 300,
        new_treasury,
        new_admin: vk_cred(admin_vkh),
        new_delay_ms: 120_000,
        continuing_output_index: 0,
      },
      own,
      propose_tx,
    ),
    settings.spend(
      seed,
      Some(d1),
      ExecuteUpdate { continuing_output_index: 0 },
      own,
      execute_tx,
    ),
  }
}

test settings_execute_fail_before_delay() fail {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let pending =
    PendingSettingsUpdate {
      new_fee_bps: 300,
      new_treasury: base_address(treasury_vkh, treasury_vkh),
      new_admin: vk_cred(admin_vkh),
      new_delay_ms: 60_000,
      effective_after: 1_060_000,
    }
  let d1 = sample_settings(Some(pending))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d1))],
      outputs: [
        make_output(
          s_addr,
          s_val,
          InlineDatum(SettingsDatum { ..d1, fee_bps: 300, pending_update: None }),
        ),
      ],
      // Exact effective_after is NOT strictly after -> must fail
      validity_range: interval.after(1_060_000),
      extra_signatories: [admin_vkh],
    }
  settings.spend(seed, Some(d1), ExecuteUpdate { continuing_output_index: 0 }, own, tx)
}

test settings_propose_fail_non_admin() fail {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let d0 = sample_settings(None)
  let pending =
    PendingSettingsUpdate {
      new_fee_bps: 500,
      new_treasury: base_address(attacker_vkh, attacker_vkh),
      new_admin: vk_cred(attacker_vkh),
      new_delay_ms: 0,
      effective_after: 1_060_000,
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d0))],
      outputs: [make_output(s_addr, s_val, InlineDatum(SettingsDatum { ..d0, pending_update: Some(pending) }))],
      validity_range: interval.between(900_000, 1_000_000),
      extra_signatories: [attacker_vkh],
    }
  settings.spend(
    seed,
    Some(d0),
    ProposeUpdate {
      new_fee_bps: 500,
      new_treasury: base_address(attacker_vkh, attacker_vkh),
      new_admin: vk_cred(attacker_vkh),
      new_delay_ms: 0,
      continuing_output_index: 0,
    },
    own,
    tx,
  )
}

test settings_propose_fail_infinite_upper_bound() fail {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let d0 = sample_settings(None)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d0))],
      outputs: [make_output(s_addr, s_val, InlineDatum(d0))],
      validity_range: interval.after(1_000_000),
      extra_signatories: [admin_vkh],
    }
  settings.spend(
    seed,
    Some(d0),
    ProposeUpdate {
      new_fee_bps: 300,
      new_treasury: base_address(treasury_vkh, treasury_vkh),
      new_admin: vk_cred(admin_vkh),
      new_delay_ms: 60_000,
      continuing_output_index: 0,
    },
    own,
    tx,
  )
}

test settings_cancel_update_and_reject_ref_script() fail {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let pending =
    PendingSettingsUpdate {
      new_fee_bps: 300,
      new_treasury: base_address(treasury_vkh, treasury_vkh),
      new_admin: vk_cred(admin_vkh),
      new_delay_ms: 60_000,
      effective_after: 1_060_000,
    }
  let d1 = sample_settings(Some(pending))
  let bad_out =
    Output {
      ..make_output(s_addr, s_val, InlineDatum(sample_settings(None))),
      reference_script: test_ref_script,
    }
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d1))],
      outputs: [bad_out],
      extra_signatories: [admin_vkh],
    }
  settings.spend(seed, Some(d1), CancelUpdate { continuing_output_index: 0 }, own, tx)
}

test settings_cancel_update_success() {
  let seed = out_ref(seed_tx_id, 0)
  let own = out_ref(seed_tx_id, 1)
  let s_addr = script_address(settings_policy)
  let s_val = merge(from_lovelace(2_000_000), from_asset(settings_policy, settings_token_name, 1))
  let pending =
    PendingSettingsUpdate {
      new_fee_bps: 300,
      new_treasury: base_address(treasury_vkh, treasury_vkh),
      new_admin: vk_cred(admin_vkh),
      new_delay_ms: 60_000,
      effective_after: 1_060_000,
    }
  let d1 = sample_settings(Some(pending))
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(own, s_addr, s_val, InlineDatum(d1))],
      outputs: [make_output(s_addr, s_val, InlineDatum(sample_settings(None)))],
      extra_signatories: [admin_vkh],
    }
  settings.spend(seed, Some(d1), CancelUpdate { continuing_output_index: 0 }, own, tx)
}
