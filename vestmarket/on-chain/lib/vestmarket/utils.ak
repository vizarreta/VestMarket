use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/interval.{Finite, IntervalBound}
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId, ada_policy_id}
use cardano/transaction.{
  Datum, InlineDatum, Input, Output, OutputReference, Transaction, ValidityRange,
}
use vestmarket/types.{bps_denominator, max_fee_bps}

/// Verify authorization for either a verification key (signature) or a script
/// credential (withdraw-0 presence in `tx.withdrawals`).
pub fn credential_authorized(cred: Credential, tx: Transaction) -> Bool {
  when cred is {
    VerificationKey(vkh) -> list.has(tx.extra_signatories, vkh)
    Script(sh) -> pairs.has_key(tx.withdrawals, Script(sh))
  }
}

/// Check that `value` contains no native assets at all (ADA only).
pub fn is_ada_only(value: Assets) -> Bool {
  assets.without_lovelace(value) == assets.zero
}

/// Check that every policy present in `value` belongs to `allowed_policies`.
pub fn only_allowed_policies(
  value: Assets,
  allowed_policies: List<PolicyId>,
) -> Bool {
  list.all(
    assets.policies(value),
    fn(policy) { policy == ada_policy_id || list.has(allowed_policies, policy) },
  )
}

/// Verify that `mint` under `policy_id` mints/burns a single asset `(asset_name, expected_qty)`.
pub fn is_single_mint(
  mint: Assets,
  policy_id: PolicyId,
  asset_name: AssetName,
  expected_qty: Int,
) -> Bool {
  when mint |> assets.tokens(policy_id) |> dict.to_pairs() is {
    [Pair(name, qty)] -> name == asset_name && qty == expected_qty
    _ -> False
  }
}

/// Extract the effective lower bound POSIX timestamp (inclusive) from a validity range.
pub fn finite_lower_bound(range: ValidityRange) -> Int {
  expect !interval.is_empty(range)
  expect Finite(t) = range.lower_bound.bound_type
  if range.lower_bound.is_inclusive {
    t
  } else {
    t + 1
  }
}

/// Extract a safe upper-bound POSIX timestamp (>= actual tx time) from a finite upper bound.
pub fn finite_upper_bound(bound: IntervalBound) -> Int {
  expect Finite(t) = bound.bound_type
  t
}

/// Compute exact ceiling division `ceil(num / den)` for positive integers.
/// Ensures seller prices never round down against the seller.
pub fn ceil_div(num: Int, den: Int) -> Int {
  expect num > 0 && den > 0
  ( num + den - 1 ) / den
}

/// Compute protocol fee `floor(price * fee_bps / 10000)`.
pub fn compute_fee(price: Int, fee_bps: Int) -> Int {
  expect price > 0 && fee_bps >= 0 && fee_bps <= max_fee_bps
  price * fee_bps / bps_denominator
}

/// Compute required unvested remainder at `now` for a linear schedule.
/// Returns `0` once `now >= end_time`, and rounds unvested UP so a claimant
/// can never withdraw more than `floor(total * elapsed / duration)`.
pub fn compute_unvested(
  total_amount: Int,
  start_time: Int,
  end_time: Int,
  now: Int,
) -> Int {
  expect total_amount > 0 && end_time >= start_time
  if now <= start_time {
    total_amount
  } else if now >= end_time {
    0
  } else {
    let duration = end_time - start_time
    let remaining = end_time - now
    ( total_amount * remaining + duration - 1 ) / duration
  }
}

/// Validate a clean ADA-only payment output tagged with `InlineDatum(out_ref)`.
pub fn is_valid_tagged_ada_payout(
  out: Output,
  expected_address: Address,
  out_ref: OutputReference,
  min_lovelace: Int,
) -> Bool {
  let expected_datum: Datum = InlineDatum(out_ref)
  and {
    out.address == expected_address,
    out.datum == expected_datum,
    out.reference_script == None,
    is_ada_only(out.value),
    assets.lovelace_of(out.value) >= min_lovelace,
  }
}

/// Find the unique own input being spent by `own_ref`.
pub fn resolve_own_input(
  inputs: List<Input>,
  own_ref: OutputReference,
) -> Input {
  expect Some(own_input) =
    list.find(inputs, fn(i) { i.output_reference == own_ref })
  own_input
}
