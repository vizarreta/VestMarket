import {
  BuiltTx,
  DEFAULT_PROTOCOL_PARAMETERS,
  MeshWallet,
  OfflineEvaluator,
  toMeshUtxo,
  UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  addressToCredential,
  ceilDiv,
  computeClaimable,
  computeListingMetrics,
  computeProtocolFee,
  computeUnvested,
  decodeListingDatum,
  decodeSettingsDatum,
  decodeVestingDatum,
  getBundledValidators,
  hasBundledBlueprint,
  VESTING_RIGHT_TOKEN_NAME_HEX,
  VestMarketContract,
} from "./contract.js";

const bundled = hasBundledBlueprint();

const SEED_UTXO = {
  txHash: "0000000000000000000000000000000000000000000000000000000000000000",
  outputIndex: 0,
};

function createOfflineLedger() {
  const utxos = new Map<string, UTxO>();
  const wallets: MeshWallet[] = [];
  const key = (txHash: string, outputIndex: number) => `${txHash}#${outputIndex}`;

  const clearWalletCaches = () => {
    for (const wallet of wallets) {
      (
        wallet as unknown as { _fetcher?: { clearVolatile?: () => void } }
      )._fetcher?.clearVolatile?.();
    }
  };

  const registerWallet = (wallet: MeshWallet) => {
    wallets.push(wallet);
  };

  const add = (u: UTxO) => {
    utxos.set(key(u.input.txHash, u.input.outputIndex), u);
    clearWalletCaches();
  };

  const applyBuiltTx = (built: BuiltTx) => {
    for (const inp of built.inputs) {
      utxos.delete(key(inp.txHash, inp.outputIndex));
    }
    for (const out of built.outputs) {
      utxos.set(key(out.txHash, out.outputIndex), toMeshUtxo(out));
    }
    clearWalletCaches();
  };

  const fetcher = {
    fetchAddressUTxOs: async (address: string) =>
      [...utxos.values()].filter((u) => u.output.address === address),
    fetchUTxOs: async (txHash: string, index?: number) =>
      [...utxos.values()].filter(
        (u) =>
          u.input.txHash === txHash &&
          (index === undefined || u.input.outputIndex === index),
      ),
    fetchProtocolParameters: async () => DEFAULT_PROTOCOL_PARAMETERS,
    submitTx: async (tx: string) => tx,
  };

  return { utxos, add, applyBuiltTx, registerWallet, fetcher };
}

describe("VestMarket off-chain unit & Scalus UPLC evaluation", () => {
  it("computes exact fractional ceil, floor fee, linear vesting, and market metrics", () => {
    expect(ceilDiv(10_000_001n, 2n)).toBe(5_000_001n);
    expect(ceilDiv(10_000_000n, 2n)).toBe(5_000_000n);
    expect(() => ceilDiv(0n, 1n)).toThrow();
    expect(() => ceilDiv(10n, 0n)).toThrow();

    expect(computeProtocolFee(100_000_001n, 250)).toBe(2_500_000n);
    expect(computeProtocolFee(10_000_000n, 0)).toBe(0n);

    expect(computeUnvested(1000n, 1000, 2000, 1000)).toBe(1000n);
    expect(computeUnvested(1000n, 1000, 2000, 1250)).toBe(750n);
    expect(computeUnvested(1000n, 1000, 2000, 2000)).toBe(0n);
    expect(computeClaimable(1000n, 750n, 1000, 2000, 1600)).toEqual({
      unvested: 400n,
      claimable: 350n,
    });

    const metrics = computeListingMetrics({
      remainingLocked: 1000n,
      askPriceLovelace: 80_000_000n,
      spotPricePerUnitLovelace: 100_000,
      nowMs: 1_000_000,
      endTimeMs: 1_000_000 + 180 * 24 * 60 * 60 * 1000,
    });
    expect(metrics.discountPct).toBeCloseTo(20, 5);
    expect(metrics.impliedReturnPct).toBeCloseTo(25, 5);
    expect(metrics.annualizedAprPct).toBeGreaterThan(45);
  });

  it.runIf(bundled)("bundles all 6 VestMarket validators and derives deterministic addresses", () => {
    const v = getBundledValidators();
    expect(v.linearVesting.length).toBeGreaterThan(0);
    expect(v.settings.length).toBeGreaterThan(0);
    expect(v.vestingRightNft.length).toBeGreaterThan(0);
    expect(v.vestingClaimRouter.length).toBeGreaterThan(0);
    expect(v.vestingMarket.length).toBeGreaterThan(0);
    expect(v.unspendable.length).toBeGreaterThan(0);

    const contract = new VestMarketContract({
      network: "preprod",
      wallet: undefined as never,
    });
    const core = contract.getCoreAddresses();
    const settingsScripts = contract.getSettingsScripts(SEED_UTXO);
    const posScripts = contract.getPositionScripts(SEED_UTXO);

    expect(core.linearVestingAddress.startsWith("addr_test")).toBe(true);
    expect(core.unspendableAddress.startsWith("addr_test")).toBe(true);
    expect(settingsScripts.settingsPolicyId).toMatch(/^[0-9a-f]{56}$/);
    expect(settingsScripts.marketAddress.startsWith("addr_test")).toBe(true);
    expect(posScripts.rightPolicyId).toMatch(/^[0-9a-f]{56}$/);
    expect(posScripts.routerRewardAddress.startsWith("stake_test")).toBe(true);
  });

  it.runIf(bundled)(
    "executes full Settings -> Lock -> Partial Claim -> List -> Buy -> Final Claim -> Cancel via OfflineEvaluatorScalus",
    async () => {
      const ledger = createOfflineLedger();
      const evaluator = new OfflineEvaluator(ledger.fetcher as never, "preprod");
      const costModels = evaluator.costModels;

      const adminWords = MeshWallet.brew() as string[];
      const sellerWords = MeshWallet.brew() as string[];
      const buyerWords = MeshWallet.brew() as string[];
      const treasuryWords = MeshWallet.brew() as string[];

      const makeFundedWallet = async (
        words: string[],
        txPrefix: string,
        lovelace: string,
      ) => {
        const wallet = new MeshWallet({
          networkId: 0,
          fetcher: ledger.fetcher as never,
          submitter: ledger.fetcher as never,
          key: { type: "mnemonic", words },
        });
        await wallet.init();
        ledger.registerWallet(wallet);
        const address = await wallet.getChangeAddress();
        ledger.add({
          input: { txHash: txPrefix.repeat(64), outputIndex: 0 },
          output: { address, amount: [{ unit: "lovelace", quantity: lovelace }] },
        });
        ledger.add({
          input: { txHash: txPrefix.repeat(64), outputIndex: 1 },
          output: { address, amount: [{ unit: "lovelace", quantity: "10000000" }] },
        });
        const contract = new VestMarketContract({
          provider: ledger.fetcher as never,
          network: "preprod",
          wallet,
          params: DEFAULT_PROTOCOL_PARAMETERS,
          costModels,
        });
        return { wallet, address, contract };
      };

      const admin = await makeFundedWallet(adminWords, "1", "500000000");
      const seller = await makeFundedWallet(sellerWords, "2", "500000000");
      const buyer = await makeFundedWallet(buyerWords, "3", "500000000");
      const treasury = await makeFundedWallet(treasuryWords, "4", "10000000");

      // 1. Deploy Settings (2.5% fee = 250 bps, 60s delay)
      const deployed = await admin.contract.deploySettings({
        feeBps: 250,
        treasuryAddress: treasury.address,
        adminAddressOrCredential: admin.address,
        updateDelayMs: 60_000,
      });
      await deployed.built.sign();
      ledger.applyBuiltTx(deployed.built);

      let settingsUtxo = (await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.settingsAddress))[0]!;
      expect(settingsUtxo).toBeDefined();
      expect(decodeSettingsDatum(settingsUtxo.output.plutusData!, 0).feeBps).toBe(250);

      // 2. Propose & Execute Settings update (250 -> 300 bps)
      const baseTimeMs = 1_700_000_000_000;
      const proposeTx = await admin.contract.proposeSettingsUpdate({
        settingsSeed: deployed.seed,
        settingsUtxo,
        newFeeBps: 300,
        newTreasuryAddress: treasury.address,
        newAdmin: addressToCredential(admin.address),
        newDelayMs: 60_000,
        validUntilMs: baseTimeMs + 10_000,
      });
      await proposeTx.sign();
      ledger.applyBuiltTx(proposeTx);

      settingsUtxo = (await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.settingsAddress))[0]!;
      const proposedDatum = decodeSettingsDatum(settingsUtxo.output.plutusData!, 0);
      expect(proposedDatum.pendingUpdate?.newFeeBps).toBe(300);

      // Premature execution must fail Scalus evaluation
      await expect(
        admin.contract.executeSettingsUpdate({
          settingsSeed: deployed.seed,
          settingsUtxo,
          validFromMs: proposedDatum.pendingUpdate!.effectiveAfterMs,
        }),
      ).rejects.toThrow();

      const executeTx = await admin.contract.executeSettingsUpdate({
        settingsSeed: deployed.seed,
        settingsUtxo,
        validFromMs: proposedDatum.pendingUpdate!.effectiveAfterMs + 2_000,
      });
      await executeTx.sign();
      ledger.applyBuiltTx(executeTx);
      settingsUtxo = (await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.settingsAddress))[0]!;
      expect(decodeSettingsDatum(settingsUtxo.output.plutusData!, 0).feeBps).toBe(300);

      // 3. Lock ADA Linear Vesting position (100 ADA total, 100s duration, recovery at +200s)
      const startMs = baseTimeMs;
      const endMs = baseTimeMs + 100_000;
      const recoveryMs = baseTimeMs + 200_000;
      const locked = await admin.contract.lockVestingPosition({
        lockerAddress: admin.address,
        initialHolderAddress: seller.address,
        startTimeMs: startMs,
        endTimeMs: endMs,
        recoveryTimeMs: recoveryMs,
        vestedPolicy: "",
        vestedAssetNameHex: "",
        totalAmount: 100_000_000n,
      });
      await locked.built.sign();
      ledger.applyBuiltTx(locked.built);

      const core = admin.contract.getCoreAddresses();
      let vestingUtxo = (await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress))[0]!;
      const sellerNftUtxo = (await ledger.fetcher.fetchAddressUTxOs(seller.address)).find(
        (u) => u.output.amount.some((a) => a.unit === locked.scripts.rightUnit),
      )!;
      expect(vestingUtxo).toBeDefined();
      expect(sellerNftUtxo).toBeDefined();
      expect(decodeVestingDatum(vestingUtxo.output.plutusData!).totalAmount).toBe(100_000_000n);

      // 4. Seller performs partial claim at 40% elapsed (withdraw-0 router + linear_vesting)
      const partialClaimTx = await seller.contract.claimVesting({
        vestingUtxo,
        rightPolicyId: locked.scripts.rightPolicyId,
        holderNftUtxo: sellerNftUtxo,
        validFromMs: startMs + 40_000,
      });
      await partialClaimTx.sign();
      ledger.applyBuiltTx(partialClaimTx);

      vestingUtxo = (await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress))[0]!;
      expect(
        BigInt(vestingUtxo.output.amount.find((a) => a.unit === "lovelace")!.quantity),
      ).toBe(60_000_000n);

      // 5. Seller lists VestingRightNFT for 50.000001 ADA (ceil of 100_000_001 / 2)
      const sellerNftAfterClaim = (await ledger.fetcher.fetchAddressUTxOs(seller.address)).find(
        (u) => u.output.amount.some((a) => a.unit === locked.scripts.rightUnit),
      )!;
      const listTx = await seller.contract.listRightNft({
        settingsPolicyId: deployed.scripts.settingsPolicyId,
        nftUtxo: sellerNftAfterClaim,
        rightPolicyId: locked.scripts.rightPolicyId,
        priceNum: 100_000_001n,
        priceDen: 2n,
        vestingUtxoRef: vestingUtxo.input,
      });
      await listTx.sign();
      ledger.applyBuiltTx(listTx);

      const listingUtxo = (
        await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.marketAddress)
      )[0]!;
      expect(decodeListingDatum(listingUtxo.output.plutusData!, 0).priceNum).toBe(100_000_001n);

      // 6. Buyer purchases listing (3% fee of 50_000_001 = 1_500_000 -> seller 48_500_001, treasury 1_500_000)
      const buyTx = await buyer.contract.buyListing({
        settingsPolicyId: deployed.scripts.settingsPolicyId,
        settingsUtxo,
        listingUtxo,
      });
      await buyTx.sign();
      ledger.applyBuiltTx(buyTx);

      const treasuryUtxos = await ledger.fetcher.fetchAddressUTxOs(treasury.address);
      expect(
        treasuryUtxos.some((u) =>
          u.output.amount.some((a) => a.unit === "lovelace" && BigInt(a.quantity) >= 1_500_000n),
        ),
      ).toBe(true);

      const buyerNftUtxo = (await ledger.fetcher.fetchAddressUTxOs(buyer.address)).find(
        (u) => u.output.amount.some((a) => a.unit === locked.scripts.rightUnit),
      )!;
      expect(buyerNftUtxo).toBeDefined();

      // 7. Buyer claims remaining 60 ADA after vesting endTime via withdraw-0 router
      const finalClaimTx = await buyer.contract.claimVesting({
        vestingUtxo,
        rightPolicyId: locked.scripts.rightPolicyId,
        holderNftUtxo: buyerNftUtxo,
        validFromMs: endMs + 1_000,
      });
      await finalClaimTx.sign();
      ledger.applyBuiltTx(finalClaimTx);

      const remainingVesting = await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress);
      expect(remainingVesting.length).toBe(0);

      // 8. Second position: test CancelListing (without Settings) & CancelVesting (after recoveryTime)
      const locked2 = await admin.contract.lockVestingPosition({
        lockerAddress: admin.address,
        initialHolderAddress: seller.address,
        startTimeMs: startMs,
        endTimeMs: endMs,
        recoveryTimeMs: recoveryMs,
        vestedPolicy: "",
        vestedAssetNameHex: "",
        totalAmount: 20_000_000n,
      });
      await locked2.built.sign();
      ledger.applyBuiltTx(locked2.built);

      const vesting2Utxo = (await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress))[0]!;
      const sellerNft2 = (await ledger.fetcher.fetchAddressUTxOs(seller.address)).find(
        (u) => u.output.amount.some((a) => a.unit === locked2.scripts.rightUnit),
      )!;
      const list2Tx = await seller.contract.listRightNft({
        settingsPolicyId: deployed.scripts.settingsPolicyId,
        nftUtxo: sellerNft2,
        rightPolicyId: locked2.scripts.rightPolicyId,
        priceNum: 15_000_000n,
        priceDen: 1n,
        vestingUtxoRef: vesting2Utxo.input,
      });
      await list2Tx.sign();
      ledger.applyBuiltTx(list2Tx);
      const listing2Utxo = (
        await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.marketAddress)
      )[0]!;

      const cancelListingTx = await seller.contract.cancelListing({
        settingsPolicyId: deployed.scripts.settingsPolicyId,
        listingUtxo: listing2Utxo,
      });
      await cancelListingTx.sign();
      ledger.applyBuiltTx(cancelListingTx);
      expect(
        (await ledger.fetcher.fetchAddressUTxOs(deployed.scripts.marketAddress)).length,
      ).toBe(0);

      // Locker clawback fails at recoveryTime, succeeds strictly after recoveryTime
      await expect(
        admin.contract.cancelVesting({
          vestingUtxo: vesting2Utxo,
          validFromMs: recoveryMs,
        }),
      ).rejects.toThrow();

      const cancelVestingTx = await admin.contract.cancelVesting({
        vestingUtxo: vesting2Utxo,
        validFromMs: recoveryMs + 1_000,
      });
      await cancelVestingTx.sign();
      ledger.applyBuiltTx(cancelVestingTx);
      expect(
        (await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress)).length,
      ).toBe(0);

      // 9. Reference script publishing to unspendable address
      const refTx = await admin.contract.publishReferenceScripts({
        settingsSeed: deployed.seed,
      });
      await refTx.sign();
      ledger.applyBuiltTx(refTx);
      const refUtxos = await ledger.fetcher.fetchAddressUTxOs(core.unspendableAddress);
      expect(refUtxos.length).toBe(3);
      expect(refUtxos.every((u) => Boolean(u.output.scriptRef))).toBe(true);
      expect(VESTING_RIGHT_TOKEN_NAME_HEX).toBe("564553545f5249474854");

      // 10. Native Token Linear Vesting full cycle via OfflineEvaluator
      const tokenPolicy = "aa".repeat(28);
      const tokenNameHex = "56455354"; // "VEST"
      const tokenUnit = tokenPolicy + tokenNameHex;
      ledger.add({
        input: { txHash: "5".repeat(64), outputIndex: 0 },
        output: {
          address: admin.address,
          amount: [
            { unit: "lovelace", quantity: "20000000" },
            { unit: tokenUnit, quantity: "10000" },
          ],
        },
      });
      const tokenLock = await admin.contract.lockVestingPosition({
        lockerAddress: admin.address,
        initialHolderAddress: seller.address,
        startTimeMs: startMs,
        endTimeMs: endMs,
        recoveryTimeMs: recoveryMs,
        vestedPolicy: tokenPolicy,
        vestedAssetNameHex: tokenNameHex,
        totalAmount: 10_000n,
      });
      await tokenLock.built.sign();
      ledger.applyBuiltTx(tokenLock.built);

      const tokVestingUtxo = (
        await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress)
      )[0]!;
      const sellerTokNft = (await ledger.fetcher.fetchAddressUTxOs(seller.address)).find(
        (u) => u.output.amount.some((a) => a.unit === tokenLock.scripts.rightUnit),
      )!;
      const tokClaim1 = await seller.contract.claimVesting({
        vestingUtxo: tokVestingUtxo,
        rightPolicyId: tokenLock.scripts.rightPolicyId,
        holderNftUtxo: sellerTokNft,
        validFromMs: startMs + 25_000,
      });
      await tokClaim1.sign();
      ledger.applyBuiltTx(tokClaim1);

      const tokVestingAfter = (
        await ledger.fetcher.fetchAddressUTxOs(core.linearVestingAddress)
      )[0]!;
      expect(
        BigInt(tokVestingAfter.output.amount.find((a) => a.unit === tokenUnit)!.quantity),
      ).toBe(7_500n);
      const sellerTokAfter = (await ledger.fetcher.fetchAddressUTxOs(seller.address)).find(
        (u) => u.output.amount.some((a) => a.unit === tokenLock.scripts.rightUnit),
      )!;
      expect(
        BigInt(sellerTokAfter.output.amount.find((a) => a.unit === tokenUnit)!.quantity),
      ).toBe(2_500n);
    },
    120_000,
  );
});
