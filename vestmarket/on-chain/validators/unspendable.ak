use cardano/transaction.{OutputReference, Transaction, placeholder}
use vestmarket/test_helpers.{out_ref, seed_tx_id}

/// Unspendable validator used exclusively to permanently lock protocol
/// reference scripts on-chain. Every spending/minting/withdrawal attempt fails.
validator unspendable {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    _own_ref: OutputReference,
    _tx: Transaction,
  ) {
    False
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

test unspendable_always_fails() fail {
  unspendable.spend(None, Void, out_ref(seed_tx_id, 0), placeholder)
}
