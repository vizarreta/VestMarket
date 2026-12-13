import {
  applyCborEncoding,
  applyParamsToScript,
  builtinByteString,
  BuiltTx,
  certificate,
  Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  IEvaluator,
  IFetcher,
  ISubmitter,
  mConStr0,
  mConStr1,
  mConStr2,
  mint,
  NetworkInput,
  output,
  outputReference,
  PartEntry,
  Protocol,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  scriptAddress,
  serializeAddressObj,
  spend,
  stringToHex,
  toMeshUtxo,
  TxBuilder,
  TxWallet,
  UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

// Core, framework-agnostic VestMarket off-chain bindings. Safe for browser
// frontends (no `node:fs` or Node-only dependencies).

export const LANGUAGE_VERSION = "V3" as const;
export const SETTINGS_TOKEN_NAME = "SETTINGS";
export const SETTINGS_TOKEN_NAME_HEX = stringToHex(SETTINGS_TOKEN_NAME);
export const VESTING_RIGHT_TOKEN_NAME = "VEST_RIGHT";
export const VESTING_RIGHT_TOKEN_NAME_HEX = stringToHex(VESTING_RIGHT_TOKEN_NAME);
export const MAX_FEE_BPS = 1000;
export const BPS_DENOMINATOR = 10_000n;
export const MIN_SCRIPT_UTXO_LOVELACE = 2_000_000n;
export const MIN_OUTPUT_ADA = 1_500_000n;

export type Blueprint = {
  validators: {
    title: string;
    compiledCode: string;
    hash?: string;
    [key: string]: unknown;
  }[];
  [key: string]: unknown;
};

export type VestMarketValidators = {
  linearVesting: string;
  settings: string;
  vestingRightNft: string;
  vestingClaimRouter: string;
  vestingMarket: string;
  unspendable: string;
};

export type SeedUtxo = {
  txHash: string;
  outputIndex: number;
};

export type VestingCredential =
  | { type: "KEY"; hash: string }
  | { type: "SCRIPT"; hash: string };

export type PendingSettingsUpdate = {
  newFeeBps: number;
  newTreasuryAddress: string;
  newAdmin: VestingCredential;
  newDelayMs: number;
  effectiveAfterMs: number;
};

export type SettingsDatum = {
  feeBps: number;
  treasuryAddress: string;
  admin: VestingCredential;
  updateDelayMs: number;
  pendingUpdate: PendingSettingsUpdate | null;
};

export type VestingDatum = {
  beneficiary: VestingCredential;
  locker: VestingCredential;
  startTimeMs: number;
  endTimeMs: number;
  recoveryTimeMs: number;
  vestedPolicy: string;
  vestedAssetNameHex: string;
  totalAmount: bigint;
};

export type ListingDatum = {
  sellerAddress: string;
  nftPolicy: string;
  nftAssetNameHex: string;
  priceNum: bigint;
  priceDen: bigint;
  vestingUtxo: SeedUtxo;
};

export type SettingsScripts = {
  settingsScript: string;
  settingsPolicyId: string;
  settingsAddress: string;
  settingsUnit: string;
  marketScript: string;
  marketHash: string;
  marketAddress: string;
};

export type PositionScripts = {
  nftScript: string;
  rightPolicyId: string;
  rightUnit: string;
  routerScript: string;
  routerHash: string;
  routerRewardAddress: string;
};

export type CoreAddresses = {
  linearVestingScript: string;
  linearVestingHash: string;
  linearVestingAddress: string;
  unspendableScript: string;
  unspendableHash: string;
  unspendableAddress: string;
};

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

export function getVestMarketValidators(
  blueprint: Blueprint,
): VestMarketValidators {
  return {
    linearVesting: findValidator(blueprint, "linear_vesting.spend"),
    settings: findValidator(blueprint, "settings.spend"),
    vestingRightNft: findValidator(blueprint, "vesting_right_nft.mint"),
    vestingClaimRouter: findValidator(
      blueprint,
      "vesting_claim_router.withdraw",
    ),
    vestingMarket: findValidator(blueprint, "vesting_market.spend"),
    unspendable: findValidator(blueprint, "unspendable.spend"),
  };
}

export function getBundledValidators(): VestMarketValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run `just build-on-chain` first.",
    );
  }
  return getVestMarketValidators(bundledBlueprint);
}

// ------------------------ PURE ARITHMETIC & HELPERS --------------------------

/** Exact ceiling division `ceil(num / den)` matching Aiken `ceil_div`. */
export function ceilDiv(num: bigint, den: bigint): bigint {
  if (num <= 0n || den <= 0n) {
    throw new Error("Price numerator and denominator must be positive");
  }
  return (num + den - 1n) / den;
}

/** Exact floor protocol fee `floor(price * feeBps / 10000)` matching Aiken `compute_fee`. */
export function computeProtocolFee(priceLovelace: bigint, feeBps: number): bigint {
  if (priceLovelace <= 0n) throw new Error("Price must be positive");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) {
    throw new Error(`feeBps must be an integer in 0..${MAX_FEE_BPS}`);
  }
  return (priceLovelace * BigInt(feeBps)) / BPS_DENOMINATOR;
}

/** Compute remaining unvested quantity at `nowMs` matching Aiken `compute_unvested`. */
export function computeUnvested(
  totalAmount: bigint,
  startTimeMs: number,
  endTimeMs: number,
  nowMs: number,
): bigint {
  if (totalAmount <= 0n || endTimeMs < startTimeMs) {
    throw new Error("Invalid vesting schedule parameters");
  }
  if (nowMs <= startTimeMs) return totalAmount;
  if (nowMs >= endTimeMs) return 0n;
  const duration = BigInt(endTimeMs - startTimeMs);
  const remaining = BigInt(endTimeMs - nowMs);
  return (totalAmount * remaining + duration - 1n) / duration;
}

/** Compute claimable token/lovelace amount given current UTxO balance and POSIX time. */
export function computeClaimable(
  totalAmount: bigint,
  currentLocked: bigint,
  startTimeMs: number,
  endTimeMs: number,
  nowMs: number,
): { unvested: bigint; claimable: bigint } {
  const unvested = computeUnvested(totalAmount, startTimeMs, endTimeMs, nowMs);
  const claimable = currentLocked > unvested ? currentLocked - unvested : 0n;
  return { unvested, claimable };
}

/** Compute secondary-market discount %, implied return %, and annualized APR %. */
export function computeListingMetrics(params: {
  remainingLocked: bigint;
  askPriceLovelace: bigint;
  spotPricePerUnitLovelace: number;
  nowMs: number;
  endTimeMs: number;
}): {
  spotValueLovelace: number;
  discountPct: number;
  impliedReturnPct: number;
  annualizedAprPct: number;
} {
  const { remainingLocked, askPriceLovelace, spotPricePerUnitLovelace, nowMs, endTimeMs } = params;
  const ask = Number(askPriceLovelace);
  const spotValueLovelace = Number(remainingLocked) * spotPricePerUnitLovelace;
  if (ask <= 0 || spotValueLovelace <= 0) {
    return {
      spotValueLovelace,
      discountPct: 0,
      impliedReturnPct: 0,
      annualizedAprPct: 0,
    };
  }
  const discountPct = ((spotValueLovelace - ask) / spotValueLovelace) * 100;
  const impliedReturnPct = ((spotValueLovelace - ask) / ask) * 100;
  const msRemaining = Math.max(endTimeMs - nowMs, 60_000);
  const yearsRemaining = msRemaining / (365 * 24 * 60 * 60 * 1000);
  const annualizedAprPct = impliedReturnPct / Math.max(yearsRemaining, 1 / 365);
  return {
    spotValueLovelace,
    discountPct,
    impliedReturnPct,
    annualizedAprPct,
  };
}

// --------------------------- PLUTUS DATA CODECS ------------------------------

/** Explicit Plutus Option encoding avoiding MeshJS `mOption(0)` falsy-zero bug. */
export function plutusOption<T extends Data>(value: T | undefined): Data {
  return value === undefined ? mConStr1([]) : mConStr0([value]);
}

export function credentialToPlutusData(cred: VestingCredential): Data {
  return cred.type === "SCRIPT" ? mConStr1([cred.hash]) : mConStr0([cred.hash]);
}

export function addressToCredential(bech32: string): VestingCredential {
  const parts = deserializeAddress(bech32);
  if (parts.scriptHash) return { type: "SCRIPT", hash: parts.scriptHash };
  if (parts.pubKeyHash) return { type: "KEY", hash: parts.pubKeyHash };
  throw new Error(`Address lacks payment credential: ${bech32}`);
}

export function addressToPlutusData(bech32: string): Data {
  const parts = deserializeAddress(bech32);
  const payment = parts.scriptHash
    ? mConStr1([parts.scriptHash])
    : mConStr0([parts.pubKeyHash]);
  let stake: Data = mConStr1([]);
  if (parts.stakeScriptCredentialHash) {
    stake = mConStr0([mConStr0([mConStr1([parts.stakeScriptCredentialHash])])]);
  } else if (parts.stakeCredentialHash) {
    stake = mConStr0([mConStr0([mConStr0([parts.stakeCredentialHash])])]);
  }
  return mConStr0([payment, stake]);
}

type JsonPlutus = {
  constructor?: number | bigint | string;
  fields?: JsonPlutus[];
  bytes?: string;
  int?: number | string | bigint;
};

function readConstructor(node: JsonPlutus | undefined): number {
  if (!node || node.constructor === undefined) {
    throw new Error("Expected constructor in Plutus datum");
  }
  return Number(node.constructor);
}

function readBytes(node: JsonPlutus | undefined): string {
  if (!node || typeof node.bytes !== "string") {
    throw new Error("Expected ByteString in Plutus datum");
  }
  return node.bytes;
}

function readInt(node: JsonPlutus | undefined): bigint {
  if (!node || node.int === undefined) {
    throw new Error("Expected Int in Plutus datum");
  }
  return BigInt(node.int);
}

export function jsonToCredential(node: JsonPlutus): VestingCredential {
  const ctor = readConstructor(node);
  const hash = readBytes(node.fields?.[0]);
  if (ctor === 0) return { type: "KEY", hash };
  if (ctor === 1) return { type: "SCRIPT", hash };
  throw new Error(`Invalid Credential constructor: ${ctor}`);
}

export function jsonToAddress(node: JsonPlutus, networkId: 0 | 1): string {
  const payNode = node.fields?.[0];
  const stakeNode = node.fields?.[1];
  const payCtor = readConstructor(payNode);
  const payHash = readBytes(payNode?.fields?.[0]);
  let stakeHash: string | undefined;
  let isStakeScript = false;
  if (stakeNode && readConstructor(stakeNode) === 0) {
    const inlineCred = stakeNode.fields?.[0]?.fields?.[0];
    stakeHash = readBytes(inlineCred?.fields?.[0]);
    isStakeScript = readConstructor(inlineCred) === 1;
  }
  const addrObj =
    payCtor === 1
      ? scriptAddress(payHash, stakeHash, isStakeScript)
      : pubKeyAddress(payHash, stakeHash, isStakeScript);
  return serializeAddressObj(addrObj, networkId);
}

export function encodeSettingsDatum(d: SettingsDatum): Data {
  const pendingData =
    d.pendingUpdate === null
      ? mConStr1([])
      : mConStr0([
          mConStr0([
            d.pendingUpdate.newFeeBps,
            addressToPlutusData(d.pendingUpdate.newTreasuryAddress),
            credentialToPlutusData(d.pendingUpdate.newAdmin),
            d.pendingUpdate.newDelayMs,
            d.pendingUpdate.effectiveAfterMs,
          ]),
        ]);
  return mConStr0([
    d.feeBps,
    addressToPlutusData(d.treasuryAddress),
    credentialToPlutusData(d.admin),
    d.updateDelayMs,
    pendingData,
  ]);
}

export function decodeSettingsDatum(
  plutusDataHex: string,
  networkId: 0 | 1,
): SettingsDatum {
  const root = deserializeDatum<JsonPlutus>(plutusDataHex);
  const f = root.fields ?? [];
  const pendingOpt = f[4];
  let pendingUpdate: PendingSettingsUpdate | null = null;
  if (pendingOpt && readConstructor(pendingOpt) === 0) {
    const pf = pendingOpt.fields?.[0]?.fields ?? [];
    pendingUpdate = {
      newFeeBps: Number(readInt(pf[0])),
      newTreasuryAddress: jsonToAddress(pf[1]!, networkId),
      newAdmin: jsonToCredential(pf[2]!),
      newDelayMs: Number(readInt(pf[3])),
      effectiveAfterMs: Number(readInt(pf[4])),
    };
  }
  return {
    feeBps: Number(readInt(f[0])),
    treasuryAddress: jsonToAddress(f[1]!, networkId),
    admin: jsonToCredential(f[2]!),
    updateDelayMs: Number(readInt(f[3])),
    pendingUpdate,
  };
}

export function encodeVestingDatum(d: VestingDatum): Data {
  return mConStr0([
    credentialToPlutusData(d.beneficiary),
    credentialToPlutusData(d.locker),
    d.startTimeMs,
    d.endTimeMs,
    d.recoveryTimeMs,
    d.vestedPolicy,
    d.vestedAssetNameHex,
    d.totalAmount,
  ]);
}

export function decodeVestingDatum(plutusDataHex: string): VestingDatum {
  const root = deserializeDatum<JsonPlutus>(plutusDataHex);
  const f = root.fields ?? [];
  return {
    beneficiary: jsonToCredential(f[0]!),
    locker: jsonToCredential(f[1]!),
    startTimeMs: Number(readInt(f[2])),
    endTimeMs: Number(readInt(f[3])),
    recoveryTimeMs: Number(readInt(f[4])),
    vestedPolicy: readBytes(f[5]),
    vestedAssetNameHex: readBytes(f[6]),
    totalAmount: readInt(f[7]),
  };
}

export function encodeListingDatum(d: ListingDatum): Data {
  return mConStr0([
    addressToPlutusData(d.sellerAddress),
    d.nftPolicy,
    d.nftAssetNameHex,
    d.priceNum,
    d.priceDen,
    mConStr0([d.vestingUtxo.txHash, d.vestingUtxo.outputIndex]),
  ]);
}

export function decodeListingDatum(
  plutusDataHex: string,
  networkId: 0 | 1,
): ListingDatum {
  const root = deserializeDatum<JsonPlutus>(plutusDataHex);
  const f = root.fields ?? [];
  const refFields = f[5]?.fields ?? [];
  return {
    sellerAddress: jsonToAddress(f[0]!, networkId),
    nftPolicy: readBytes(f[1]),
    nftAssetNameHex: readBytes(f[2]),
    priceNum: readInt(f[3]),
    priceDen: readInt(f[4]),
    vestingUtxo: {
      txHash: readBytes(refFields[0]),
      outputIndex: Number(readInt(refFields[1])),
    },
  };
}

export function getUtxoQuantity(utxo: UTxO, unit: string): bigint {
  const asset = utxo.output.amount.find((a) => a.unit === unit);
  return asset ? BigInt(asset.quantity) : 0n;
}

// --------------------------- CONTRACT CLASS ----------------------------------

export type VestMarketProvider = IFetcher & ISubmitter;

export type VestMarketContractInput = {
  provider?: VestMarketProvider;
  network: NetworkInput;
  wallet: TxWallet;
  validators?: VestMarketValidators;
  params?: Protocol;
  costModels?: number[][];
  evaluator?: IEvaluator | null;
};

export class VestMarketContract {
  readonly provider?: VestMarketProvider;
  readonly wallet: TxWallet;
  readonly builder: TxBuilder;
  readonly validators: VestMarketValidators;
  readonly networkId: 0 | 1;

  constructor(input: VestMarketContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.validators = input.validators ?? getBundledValidators();
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
      params: input.params,
      costModels: input.costModels,
      evaluator: input.evaluator,
    });
    this.networkId = this.builder.network.networkId;
  }

  getCoreAddresses(): CoreAddresses {
    const linearVestingScript = applyCborEncoding(this.validators.linearVesting);
    const linearVestingHash = resolveScriptHash(linearVestingScript, LANGUAGE_VERSION);
    const unspendableScript = applyCborEncoding(this.validators.unspendable);
    const unspendableHash = resolveScriptHash(unspendableScript, LANGUAGE_VERSION);
    return {
      linearVestingScript,
      linearVestingHash,
      linearVestingAddress: this.builder.scriptAddress({
        code: linearVestingScript,
        version: LANGUAGE_VERSION,
      }),
      unspendableScript,
      unspendableHash,
      unspendableAddress: this.builder.scriptAddress({
        code: unspendableScript,
        version: LANGUAGE_VERSION,
      }),
    };
  }

  settingsCbor(seed: SeedUtxo): string {
    return applyParamsToScript(
      this.validators.settings,
      [outputReference(seed.txHash, seed.outputIndex)],
      "JSON",
    );
  }

  vestingRightNftCbor(seed: SeedUtxo): string {
    return applyParamsToScript(
      this.validators.vestingRightNft,
      [outputReference(seed.txHash, seed.outputIndex)],
      "JSON",
    );
  }

  vestingClaimRouterCbor(
    rightPolicyId: string,
    rightAssetNameHex = VESTING_RIGHT_TOKEN_NAME_HEX,
  ): string {
    return applyParamsToScript(
      this.validators.vestingClaimRouter,
      [builtinByteString(rightPolicyId), builtinByteString(rightAssetNameHex)],
      "JSON",
    );
  }

  vestingMarketCbor(
    settingsPolicyId: string,
    settingsAssetNameHex = SETTINGS_TOKEN_NAME_HEX,
  ): string {
    return applyParamsToScript(
      this.validators.vestingMarket,
      [builtinByteString(settingsPolicyId), builtinByteString(settingsAssetNameHex)],
      "JSON",
    );
  }

  getSettingsScripts(settingsSeed: SeedUtxo): SettingsScripts {
    const settingsScript = this.settingsCbor(settingsSeed);
    const settingsPolicyId = resolveScriptHash(settingsScript, LANGUAGE_VERSION);
    const settingsAddress = this.builder.scriptAddress({
      code: settingsScript,
      version: LANGUAGE_VERSION,
    });
    const marketScript = this.vestingMarketCbor(settingsPolicyId);
    const marketHash = resolveScriptHash(marketScript, LANGUAGE_VERSION);
    const marketAddress = this.builder.scriptAddress({
      code: marketScript,
      version: LANGUAGE_VERSION,
    });
    return {
      settingsScript,
      settingsPolicyId,
      settingsAddress,
      settingsUnit: settingsPolicyId + SETTINGS_TOKEN_NAME_HEX,
      marketScript,
      marketHash,
      marketAddress,
    };
  }

  getPositionScripts(rightSeed: SeedUtxo): PositionScripts {
    const nftScript = this.vestingRightNftCbor(rightSeed);
    const rightPolicyId = resolveScriptHash(nftScript, LANGUAGE_VERSION);
    const routerScript = this.vestingClaimRouterCbor(rightPolicyId);
    const routerHash = resolveScriptHash(routerScript, LANGUAGE_VERSION);
    const routerRewardAddress = this.builder.rewardAddress({
      code: routerScript,
      version: LANGUAGE_VERSION,
    });
    return {
      nftScript,
      rightPolicyId,
      rightUnit: rightPolicyId + VESTING_RIGHT_TOKEN_NAME_HEX,
      routerScript,
      routerHash,
      routerRewardAddress,
    };
  }

  private async pickSeedUtxo(preferred?: UTxO): Promise<UTxO> {
    if (preferred) return preferred;
    const { utxos } = await this.builder.readPayer(this.wallet);
    const first = utxos[0];
    if (!first) throw new Error("No UTxOs available in wallet");
    return toMeshUtxo(first);
  }

  // ------------------------ SETTINGS TRANSACTIONS ----------------------------

  deploySettings = async (params: {
    feeBps: number;
    treasuryAddress: string;
    adminAddressOrCredential: string | VestingCredential;
    updateDelayMs: number;
    seedUtxo?: UTxO;
  }): Promise<{ built: BuiltTx; seed: SeedUtxo; scripts: SettingsScripts }> => {
    const seedUtxo = await this.pickSeedUtxo(params.seedUtxo);
    const seed: SeedUtxo = {
      txHash: seedUtxo.input.txHash,
      outputIndex: seedUtxo.input.outputIndex,
    };
    const scripts = this.getSettingsScripts(seed);
    const admin =
      typeof params.adminAddressOrCredential === "string"
        ? addressToCredential(params.adminAddressOrCredential)
        : params.adminAddressOrCredential;

    const datum: SettingsDatum = {
      feeBps: params.feeBps,
      treasuryAddress: params.treasuryAddress,
      admin,
      updateDelayMs: params.updateDelayMs,
      pendingUpdate: null,
    };

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seedUtxo, label: "settingsSeed" }),
        mint.plutus({
          script: { code: scripts.settingsScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [SETTINGS_TOKEN_NAME_HEX]: 1n },
        }),
        output({
          address: scripts.settingsAddress,
          value: {
            [scripts.settingsUnit]: 1n,
          },
          datum: { type: "inline", data: encodeSettingsDatum(datum) },
          label: "settings",
        }),
      ],
      { payer: this.wallet },
    );

    return { built, seed, scripts };
  };

  proposeSettingsUpdate = async (params: {
    settingsSeed: SeedUtxo;
    settingsUtxo: UTxO;
    newFeeBps: number;
    newTreasuryAddress: string;
    newAdmin: VestingCredential;
    newDelayMs: number;
    validUntilMs: number;
  }): Promise<BuiltTx> => {
    const scripts = this.getSettingsScripts(params.settingsSeed);
    const current = decodeSettingsDatum(
      params.settingsUtxo.output.plutusData!,
      this.networkId,
    );
    if (current.pendingUpdate !== null) {
      throw new Error("Settings already has a pending update");
    }
    const upperBoundSlot = this.builder.slotAt(params.validUntilMs, "down");
    const effectiveUpperMs = this.builder.timeAt(upperBoundSlot);
    const nextDatum: SettingsDatum = {
      ...current,
      pendingUpdate: {
        newFeeBps: params.newFeeBps,
        newTreasuryAddress: params.newTreasuryAddress,
        newAdmin: params.newAdmin,
        newDelayMs: params.newDelayMs,
        effectiveAfterMs: effectiveUpperMs + current.updateDelayMs,
      },
    };
    if (current.admin.type !== "KEY") {
      throw new Error("proposeSettingsUpdate currently expects KEY admin");
    }
    return this.builder.build(
      [
        spend.plutus({
          utxo: params.settingsUtxo,
          script: { code: scripts.settingsScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) =>
              mConStr0([
                params.newFeeBps,
                addressToPlutusData(params.newTreasuryAddress),
                credentialToPlutusData(params.newAdmin),
                params.newDelayMs,
                tx.output("settings"),
              ]),
          },
          datum: "inline",
        }),
        output({
          address: scripts.settingsAddress,
          value: {
            [scripts.settingsUnit]: 1n,
          },
          datum: { type: "inline", data: encodeSettingsDatum(nextDatum) },
          label: "settings",
        }),
        validity({ until: params.validUntilMs }),
        guard.pubKey({ keyHash: current.admin.hash }),
      ],
      { payer: this.wallet },
    );
  };

  executeSettingsUpdate = async (params: {
    settingsSeed: SeedUtxo;
    settingsUtxo: UTxO;
    validFromMs: number;
  }): Promise<BuiltTx> => {
    const scripts = this.getSettingsScripts(params.settingsSeed);
    const current = decodeSettingsDatum(
      params.settingsUtxo.output.plutusData!,
      this.networkId,
    );
    if (!current.pendingUpdate) {
      throw new Error("No pending Settings update to execute");
    }
    if (current.admin.type !== "KEY") {
      throw new Error("executeSettingsUpdate currently expects KEY admin");
    }
    const nextDatum: SettingsDatum = {
      feeBps: current.pendingUpdate.newFeeBps,
      treasuryAddress: current.pendingUpdate.newTreasuryAddress,
      admin: current.pendingUpdate.newAdmin,
      updateDelayMs: current.pendingUpdate.newDelayMs,
      pendingUpdate: null,
    };
    return this.builder.build(
      [
        spend.plutus({
          utxo: params.settingsUtxo,
          script: { code: scripts.settingsScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) => mConStr1([tx.output("settings")]),
          },
          datum: "inline",
        }),
        output({
          address: scripts.settingsAddress,
          value: {
            [scripts.settingsUnit]: 1n,
          },
          datum: { type: "inline", data: encodeSettingsDatum(nextDatum) },
          label: "settings",
        }),
        validity({ from: params.validFromMs }),
        guard.pubKey({ keyHash: current.admin.hash }),
      ],
      { payer: this.wallet },
    );
  };

  cancelSettingsUpdate = async (params: {
    settingsSeed: SeedUtxo;
    settingsUtxo: UTxO;
  }): Promise<BuiltTx> => {
    const scripts = this.getSettingsScripts(params.settingsSeed);
    const current = decodeSettingsDatum(
      params.settingsUtxo.output.plutusData!,
      this.networkId,
    );
    if (!current.pendingUpdate) {
      throw new Error("No pending Settings update to cancel");
    }
    if (current.admin.type !== "KEY") {
      throw new Error("cancelSettingsUpdate currently expects KEY admin");
    }
    const nextDatum: SettingsDatum = { ...current, pendingUpdate: null };
    return this.builder.build(
      [
        spend.plutus({
          utxo: params.settingsUtxo,
          script: { code: scripts.settingsScript, version: LANGUAGE_VERSION },
          redeemer: {
            data: (tx) => mConStr2([tx.output("settings")]),
          },
          datum: "inline",
        }),
        output({
          address: scripts.settingsAddress,
          value: {
            [scripts.settingsUnit]: 1n,
          },
          datum: { type: "inline", data: encodeSettingsDatum(nextDatum) },
          label: "settings",
        }),
        guard.pubKey({ keyHash: current.admin.hash }),
      ],
      { payer: this.wallet },
    );
  };

  // -------------------- VESTING POSITION TRANSACTIONS ------------------------

  lockVestingPosition = async (params: {
    lockerAddress?: string;
    initialHolderAddress: string;
    startTimeMs: number;
    endTimeMs: number;
    recoveryTimeMs: number;
    vestedPolicy: string;
    vestedAssetNameHex: string;
    totalAmount: bigint;
    minAdaLovelace?: bigint;
    seedUtxo?: UTxO;
  }): Promise<{
    built: BuiltTx;
    seed: SeedUtxo;
    scripts: PositionScripts;
    vestingDatum: VestingDatum;
  }> => {
    const seedUtxo = await this.pickSeedUtxo(params.seedUtxo);
    const seed: SeedUtxo = {
      txHash: seedUtxo.input.txHash,
      outputIndex: seedUtxo.input.outputIndex,
    };
    const core = this.getCoreAddresses();
    const scripts = this.getPositionScripts(seed);
    const lockerAddr = params.lockerAddress ?? (await this.wallet.getChangeAddress());
    const locker = addressToCredential(lockerAddr);

    const vestingDatum: VestingDatum = {
      beneficiary: { type: "SCRIPT", hash: scripts.routerHash },
      locker,
      startTimeMs: params.startTimeMs,
      endTimeMs: params.endTimeMs,
      recoveryTimeMs: params.recoveryTimeMs,
      vestedPolicy: params.vestedPolicy,
      vestedAssetNameHex: params.vestedAssetNameHex,
      totalAmount: params.totalAmount,
    };

    const vestingValue: { lovelace?: bigint } & Record<string, bigint> =
      params.vestedPolicy === ""
        ? { lovelace: params.totalAmount }
        : params.minAdaLovelace !== undefined
          ? {
              lovelace: params.minAdaLovelace,
              [params.vestedPolicy + params.vestedAssetNameHex]: params.totalAmount,
            }
          : {
              [params.vestedPolicy + params.vestedAssetNameHex]: params.totalAmount,
            };

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seedUtxo, label: "rightSeed" }),
        // Register the unique reward account before the router's first withdrawal.
        certificate.legacyStakeRegistration({ stake: scripts.routerRewardAddress }),
        mint.plutus({
          script: { code: scripts.nftScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [VESTING_RIGHT_TOKEN_NAME_HEX]: 1n },
        }),
        output({
          address: core.linearVestingAddress,
          value: vestingValue,
          datum: { type: "inline", data: encodeVestingDatum(vestingDatum) },
          label: "vesting",
        }),
        output({
          address: params.initialHolderAddress,
          value: {
            [scripts.rightUnit]: 1n,
          },
          label: "rightNft",
        }),
      ],
      { payer: this.wallet },
    );

    return { built, seed, scripts, vestingDatum };
  };

  claimVesting = async (params: {
    vestingUtxo: UTxO;
    rightPolicyId: string;
    rightAssetNameHex?: string;
    holderNftUtxo: UTxO;
    validFromMs: number;
  }): Promise<BuiltTx> => {
    const core = this.getCoreAddresses();
    const rightAssetNameHex = params.rightAssetNameHex ?? VESTING_RIGHT_TOKEN_NAME_HEX;
    const rightUnit = params.rightPolicyId + rightAssetNameHex;
    const routerScript = this.vestingClaimRouterCbor(
      params.rightPolicyId,
      rightAssetNameHex,
    );
    const datum = decodeVestingDatum(params.vestingUtxo.output.plutusData!);
    const vestedUnit =
      datum.vestedPolicy === ""
        ? "lovelace"
        : datum.vestedPolicy + datum.vestedAssetNameHex;
    const currentLocked = getUtxoQuantity(params.vestingUtxo, vestedUnit);
    const inLovelace = getUtxoQuantity(params.vestingUtxo, "lovelace");

    const fromSlot = this.builder.slotAt(params.validFromMs, "up");
    const effectiveNowMs = this.builder.timeAt(fromSlot);
    const { unvested, claimable } = computeClaimable(
      datum.totalAmount,
      currentLocked,
      datum.startTimeMs,
      datum.endTimeMs,
      effectiveNowMs,
    );
    if (claimable <= 0n) {
      throw new Error("Nothing claimable yet at validFromMs");
    }

    const holderAddress = params.holderNftUtxo.output.address;
    const holderParts = deserializeAddress(holderAddress);
    if (!holderParts.pubKeyHash) {
      throw new Error("Holder NFT UTxO must belong to a verification key address");
    }

    const releasedLovelace =
      datum.vestedPolicy === "" ? claimable : unvested === 0n ? inLovelace : 0n;
    const payoutLovelace =
      releasedLovelace > MIN_OUTPUT_ADA ? releasedLovelace : MIN_OUTPUT_ADA;

    const payoutValue: { lovelace: bigint } & Record<string, bigint> =
      datum.vestedPolicy === ""
        ? {
            lovelace: payoutLovelace,
            [rightUnit]: 1n,
          }
        : {
            lovelace: payoutLovelace,
            [rightUnit]: 1n,
            [vestedUnit]: claimable,
          };

    const txParts: PartEntry[] = [
      spend.pubKey({ utxo: params.holderNftUtxo, label: "holder" }),
      spend.plutus({
        utxo: params.vestingUtxo,
        script: { code: core.linearVestingScript, version: LANGUAGE_VERSION },
        redeemer: {
          data: (tx) =>
            mConStr0([
              plutusOption(unvested > 0n ? tx.output("continuing") : undefined),
            ]),
        },
        datum: "inline",
        label: "vestingIn",
      }),
      withdrawal.plutus({
        script: { code: routerScript, version: LANGUAGE_VERSION },
        amount: 0n,
        redeemer: {
          data: (tx) =>
            mConStr0([
              tx.input(params.holderNftUtxo),
              tx.input(params.vestingUtxo),
              tx.output("payout"),
              plutusOption(unvested > 0n ? tx.output("continuing") : undefined),
            ]),
        },
        label: "router",
      }),
      output({
        address: holderAddress,
        value: payoutValue,
        label: "payout",
      }),
      validity({ from: params.validFromMs }),
      guard.pubKey({ keyHash: holderParts.pubKeyHash }),
    ];

    if (unvested > 0n) {
      const contValue: { lovelace: bigint } & Record<string, bigint> =
        datum.vestedPolicy === ""
          ? { lovelace: unvested }
          : {
              lovelace: inLovelace,
              [vestedUnit]: unvested,
            };
      txParts.push(
        output({
          address: core.linearVestingAddress,
          value: contValue,
          datum: { type: "inline", data: encodeVestingDatum(datum) },
          label: "continuing",
        }),
      );
    }

    return this.builder.build(txParts, { payer: this.wallet });
  };

  cancelVesting = async (params: {
    vestingUtxo: UTxO;
    validFromMs: number;
  }): Promise<BuiltTx> => {
    const core = this.getCoreAddresses();
    const datum = decodeVestingDatum(params.vestingUtxo.output.plutusData!);
    if (datum.locker.type !== "KEY") {
      throw new Error("cancelVesting expects KEY locker credential");
    }
    return this.builder.build(
      [
        spend.plutus({
          utxo: params.vestingUtxo,
          script: { code: core.linearVestingScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) },
          datum: "inline",
        }),
        validity({ from: params.validFromMs }),
        guard.pubKey({ keyHash: datum.locker.hash }),
      ],
      { payer: this.wallet },
    );
  };

  // ---------------------- SECONDARY MARKET TRANSACTIONS ----------------------

  listRightNft = async (params: {
    settingsPolicyId: string;
    nftUtxo: UTxO;
    rightPolicyId: string;
    rightAssetNameHex?: string;
    priceNum: bigint;
    priceDen: bigint;
    vestingUtxoRef: SeedUtxo;
    sellerAddress?: string;
  }): Promise<BuiltTx> => {
    const rightAssetNameHex = params.rightAssetNameHex ?? VESTING_RIGHT_TOKEN_NAME_HEX;
    const rightUnit = params.rightPolicyId + rightAssetNameHex;
    const marketScript = this.vestingMarketCbor(params.settingsPolicyId);
    const marketAddress = this.builder.scriptAddress({
      code: marketScript,
      version: LANGUAGE_VERSION,
    });
    const sellerAddress =
      params.sellerAddress ?? (await this.wallet.getChangeAddress());

    if (params.priceNum <= 0n || params.priceDen <= 0n) {
      throw new Error("Listing price numerator and denominator must be > 0");
    }

    const listingDatum: ListingDatum = {
      sellerAddress,
      nftPolicy: params.rightPolicyId,
      nftAssetNameHex: rightAssetNameHex,
      priceNum: params.priceNum,
      priceDen: params.priceDen,
      vestingUtxo: params.vestingUtxoRef,
    };

    return this.builder.build(
      [
        spend.pubKey({ utxo: params.nftUtxo, label: "nftSource" }),
        output({
          address: marketAddress,
          value: {
            [rightUnit]: 1n,
          },
          datum: { type: "inline", data: encodeListingDatum(listingDatum) },
          label: "listing",
        }),
      ],
      { payer: this.wallet },
    );
  };

  buyListing = async (params: {
    settingsPolicyId: string;
    settingsUtxo: UTxO;
    listingUtxo: UTxO;
    buyerAddress?: string;
  }): Promise<BuiltTx> => {
    const marketScript = this.vestingMarketCbor(params.settingsPolicyId);
    const listing = decodeListingDatum(
      params.listingUtxo.output.plutusData!,
      this.networkId,
    );
    const settings = decodeSettingsDatum(
      params.settingsUtxo.output.plutusData!,
      this.networkId,
    );
    const price = ceilDiv(listing.priceNum, listing.priceDen);
    const fee = computeProtocolFee(price, settings.feeBps);
    const sellerPayout = price - fee;
    const buyerAddress =
      params.buyerAddress ?? (await this.wallet.getChangeAddress());
    const rightUnit = listing.nftPolicy + listing.nftAssetNameHex;

    const tagDatum = mConStr0([
      params.listingUtxo.input.txHash,
      params.listingUtxo.input.outputIndex,
    ]);

    const txParts: PartEntry[] = [
      referenceInput({ utxo: params.settingsUtxo, label: "settingsRef" }),
      spend.plutus({
        utxo: params.listingUtxo,
        script: { code: marketScript, version: LANGUAGE_VERSION },
        redeemer: {
          data: (tx) =>
            mConStr0([
              tx.referenceInput(params.settingsUtxo),
              tx.output("seller"),
              plutusOption(fee > 0n ? tx.output("treasury") : undefined),
            ]),
        },
        datum: "inline",
        label: "listingIn",
      }),
      output({
        address: buyerAddress,
        value: {
          [rightUnit]: 1n,
        },
        label: "buyerNft",
      }),
      output({
        address: listing.sellerAddress,
        value: {
          lovelace: sellerPayout > MIN_OUTPUT_ADA ? sellerPayout : MIN_OUTPUT_ADA,
        },
        datum: { type: "inline", data: tagDatum },
        label: "seller",
      }),
    ];

    if (fee > 0n) {
      txParts.push(
        output({
          address: settings.treasuryAddress,
          value: {
            lovelace: fee > MIN_OUTPUT_ADA ? fee : MIN_OUTPUT_ADA,
          },
          datum: { type: "inline", data: tagDatum },
          label: "treasury",
        }),
      );
    }

    return this.builder.build(txParts, { payer: this.wallet });
  };

  cancelListing = async (params: {
    settingsPolicyId: string;
    listingUtxo: UTxO;
    returnNftToAddress?: string;
  }): Promise<BuiltTx> => {
    const marketScript = this.vestingMarketCbor(params.settingsPolicyId);
    const listing = decodeListingDatum(
      params.listingUtxo.output.plutusData!,
      this.networkId,
    );
    const sellerParts = deserializeAddress(listing.sellerAddress);
    if (!sellerParts.pubKeyHash) {
      throw new Error("cancelListing requires verification-key seller address");
    }
    const rightUnit = listing.nftPolicy + listing.nftAssetNameHex;
    const returnAddress = params.returnNftToAddress ?? listing.sellerAddress;

    return this.builder.build(
      [
        spend.plutus({
          utxo: params.listingUtxo,
          script: { code: marketScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) },
          datum: "inline",
        }),
        output({
          address: returnAddress,
          value: {
            [rightUnit]: 1n,
          },
          label: "returnedNft",
        }),
        guard.pubKey({ keyHash: sellerParts.pubKeyHash }),
      ],
      { payer: this.wallet },
    );
  };

  publishReferenceScripts = async (params: {
    settingsSeed: SeedUtxo;
  }): Promise<BuiltTx> => {
    const core = this.getCoreAddresses();
    const settingsScripts = this.getSettingsScripts(params.settingsSeed);
    return this.builder.build(
      [
        output({
          address: core.unspendableAddress,
          value: {},
          scriptRef: {
            code: core.linearVestingScript,
            version: LANGUAGE_VERSION,
          },
          label: "refLinearVesting",
        }),
        output({
          address: core.unspendableAddress,
          value: {},
          scriptRef: {
            code: settingsScripts.marketScript,
            version: LANGUAGE_VERSION,
          },
          label: "refVestingMarket",
        }),
        output({
          address: core.unspendableAddress,
          value: {},
          scriptRef: {
            code: settingsScripts.settingsScript,
            version: LANGUAGE_VERSION,
          },
          label: "refSettings",
        }),
      ],
      { payer: this.wallet },
    );
  };
}
