use aiken/collection/list
use cardano/assets.{PolicyId, from_asset, from_lovelace}
use cardano/transaction.{NoDatum, OutputReference, Transaction, placeholder}
use vestmarket/test_helpers.{
  base_address, make_input, nft_policy_a, out_ref, seed_tx_id, seller_vkh,
}
use vestmarket/types.{BurnNft, MintNft, NftAction, vesting_right_token_name}
use vestmarket/utils.{is_single_mint}

/// One-shot minting policy for transferable linear-vesting claim right NFTs.
/// Guarantees at most 1 `"VEST_RIGHT"` token can ever exist per `seed_utxo`.
validator vesting_right_nft(seed_utxo: OutputReference) {
  mint(rdmr: NftAction, policy_id: PolicyId, tx: Transaction) {
    when rdmr is {
      MintNft -> {
        expect Some(_seed_spent) =
          list.find(tx.inputs, fn(i) { i.output_reference == seed_utxo })
        is_single_mint(tx.mint, policy_id, vesting_right_token_name, 1)
      }
      BurnNft -> is_single_mint(tx.mint, policy_id, vesting_right_token_name, -1)
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

test nft_mint_success() {
  let seed = out_ref(seed_tx_id, 0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(seed, base_address(seller_vkh, seller_vkh), from_lovelace(2_000_000), NoDatum)],
      mint: from_asset(nft_policy_a, vesting_right_token_name, 1),
    }
  vesting_right_nft.mint(seed, MintNft, nft_policy_a, tx)
}

test nft_mint_fail_wrong_amount() fail {
  let seed = out_ref(seed_tx_id, 0)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(seed, base_address(seller_vkh, seller_vkh), from_lovelace(2_000_000), NoDatum)],
      mint: from_asset(nft_policy_a, vesting_right_token_name, 2),
    }
  vesting_right_nft.mint(seed, MintNft, nft_policy_a, tx)
}

test nft_mint_fail_without_seed() fail {
  let seed = out_ref(seed_tx_id, 0)
  let other = out_ref(seed_tx_id, 1)
  let tx =
    Transaction {
      ..placeholder,
      inputs: [make_input(other, base_address(seller_vkh, seller_vkh), from_lovelace(2_000_000), NoDatum)],
      mint: from_asset(nft_policy_a, vesting_right_token_name, 1),
    }
  vesting_right_nft.mint(seed, MintNft, nft_policy_a, tx)
}

test nft_burn_success() {
  let seed = out_ref(seed_tx_id, 0)
  let tx =
    Transaction {
      ..placeholder,
      mint: from_asset(nft_policy_a, vesting_right_token_name, -1),
    }
  vesting_right_nft.mint(seed, BurnNft, nft_policy_a, tx)
}
