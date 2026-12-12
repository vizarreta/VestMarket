use aiken/builtin
use vestmarket/types.{bps_denominator, max_fee_bps}
use vestmarket/utils.{ceil_div, compute_fee, compute_unvested}

fn lcg_int_between(lo: Int, hi: Int) -> Fuzzer<Int> {
  fn(prng: PRNG) -> Option<(PRNG, Int)> {
    when prng is {
      Seeded { seed, choices } -> {
        let h = builtin.blake2b_256(seed)
        let raw = builtin.bytearray_to_integer(False, builtin.slice_bytearray(0, 8, h))
        let span = hi - lo + 1
        let val = lo + raw % span
        Some((Seeded { seed: h, choices }, val))
      }
      Replayed { cursor, choices } ->
        if cursor < builtin.length_of_bytearray(choices) {
          let b = builtin.index_bytearray(choices, cursor)
          Some((
            Replayed { cursor: cursor + 1, choices },
            lo + b % ( hi - lo + 1 ),
          ))
        } else {
          None
        }
    }
  }
}

fn both_fuzzer(fa: Fuzzer<a>, fb: Fuzzer<b>) -> Fuzzer<(a, b)> {
  fn(prng: PRNG) {
    when fa(prng) is {
      None -> None
      Some((p1, a)) ->
        when fb(p1) is {
          None -> None
          Some((p2, b)) -> Some((p2, (a, b)))
        }
    }
  }
}

fn positive_price_fuzzer() -> Fuzzer<(Int, Int)> {
  both_fuzzer(
    lcg_int_between(1, 100_000_000_000),
    lcg_int_between(1, 10_000),
  )
}

fn fee_fuzzer() -> Fuzzer<(Int, Int)> {
  both_fuzzer(
    lcg_int_between(1, 100_000_000_000),
    lcg_int_between(0, max_fee_bps),
  )
}

fn vesting_fuzzer() -> Fuzzer<(Int, Int, Int)> {
  fn(prng: PRNG) {
    when lcg_int_between(1, 1_000_000_000)(prng) is {
      None -> None
      Some((p1, total)) ->
        when lcg_int_between(1, 1_000_000_000)(p1) is {
          None -> None
          Some((p2, duration)) ->
            when lcg_int_between(0, duration)(p2) is {
              None -> None
              Some((p3, elapsed)) -> Some((p3, (total, duration, elapsed)))
            }
        }
    }
  }
}

test prop_ceil_div_never_undercharges_seller(
  (num, den) via positive_price_fuzzer(),
) {
  let price = ceil_div(num, den)
  and {
    price >= 1,
    price * den >= num,
    ( price - 1 ) * den < num,
  }
}

test prop_fee_is_exact_floor_and_conserves_value(
  (price, fee_bps) via fee_fuzzer(),
) {
  let fee = compute_fee(price, fee_bps)
  let seller_payout = price - fee
  and {
    fee >= 0,
    seller_payout >= 0,
    seller_payout + fee == price,
    fee * bps_denominator <= price * fee_bps,
    ( fee + 1 ) * bps_denominator > price * fee_bps,
  }
}

test prop_linear_vesting_monotone_and_conservative(
  (total, duration, elapsed) via vesting_fuzzer(),
) {
  let start = 1_000_000
  let end = start + duration
  let now = start + elapsed
  let unvested = compute_unvested(total, start, end, now)
  let vested = total - unvested
  and {
    unvested >= 0,
    unvested <= total,
    vested * duration <= total * elapsed,
    compute_unvested(total, start, end, start) == total,
    compute_unvested(total, start, end, end) == 0,
  }
}
