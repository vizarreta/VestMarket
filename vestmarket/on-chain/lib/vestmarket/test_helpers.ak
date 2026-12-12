use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets, zero}
use cardano/transaction.{
  Datum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}

pub const seed_tx_id =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const alt_tx_id =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const seller_vkh =
  #"11111111111111111111111111111111111111111111111111111111"

pub const seller_stake_vkh =
  #"12121212121212121212121212121212121212121212121212121212"

pub const buyer_vkh =
  #"22222222222222222222222222222222222222222222222222222222"

pub const locker_vkh =
  #"33333333333333333333333333333333333333333333333333333333"

pub const admin_vkh =
  #"44444444444444444444444444444444444444444444444444444444"

pub const treasury_vkh =
  #"55555555555555555555555555555555555555555555555555555555"

pub const attacker_vkh =
  #"99999999999999999999999999999999999999999999999999999999"

pub const nft_policy_a =
  #"aaaa0000000000000000000000000000000000000000000000000000"

pub const nft_policy_b =
  #"bbbb0000000000000000000000000000000000000000000000000000"

pub const vested_token_policy =
  #"cccc0000000000000000000000000000000000000000000000000000"

pub const settings_policy =
  #"dddd0000000000000000000000000000000000000000000000000000"

pub const vesting_script_hash =
  #"eeee0000000000000000000000000000000000000000000000000000"

pub const router_script_hash =
  #"ffff0000000000000000000000000000000000000000000000000000"

pub const market_script_hash =
  #"77770000000000000000000000000000000000000000000000000000"

pub fn out_ref(tx_id: ByteArray, index: Int) -> OutputReference {
  OutputReference { transaction_id: tx_id, output_index: index }
}

pub fn base_address(pay_vkh: ByteArray, stake_vkh: ByteArray) -> Address {
  address.from_verification_key(pay_vkh)
    |> address.with_delegation_key(stake_vkh)
}

pub fn script_address(script_hash: ByteArray) -> Address {
  address.from_script(script_hash)
}

pub fn make_output(
  addr: Address,
  value: Assets,
  datum: Datum,
) -> Output {
  Output { address: addr, value, datum, reference_script: None }
}

pub fn make_input(
  ref: OutputReference,
  addr: Address,
  value: Assets,
  datum: Datum,
) -> Input {
  Input { output_reference: ref, output: make_output(addr, value, datum) }
}

pub fn empty_input(ref: OutputReference, vkh: ByteArray) -> Input {
  make_input(ref, address.from_verification_key(vkh), zero, NoDatum)
}

pub fn vk_cred(vkh: ByteArray) -> Credential {
  VerificationKey(vkh)
}

pub fn script_cred(sh: ByteArray) -> Credential {
  Script(sh)
}

pub fn base_tx() -> Transaction {
  placeholder
}
