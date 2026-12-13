import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint, VestMarketContract } from "./contract.js";
import { resolveNetwork } from "./node.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && !canRun) {
  describe("VestMarket round-trip on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(indexerUrl ? "Missing bundled blueprint." : "Missing INDEXER_URL for required devnet test.");
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for devnet state");
}

async function confirmed(
  provider: YaciProvider,
  txHash: string,
  tries = 60,
  ms = 1000,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch {
      // not indexed yet
    }
    await wait(ms);
  }
  throw new Error(`tx ${txHash} not confirmed on devnet in time`);
}

(canRun ? describe : describe.skip)("VestMarket round-trip on a Yaci devnet", () => {
  it("runs Settings -> Lock -> List -> Buy -> Partial Claim -> Final Claim", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const makeWallet = async () => {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      const address = await wallet.getChangeAddress();
      await provider.addressTopup(address, "10");
      await provider.addressTopup(address, "10000");
      await poll(
        () => provider.fetchAddressUTxOs(address),
        (utxos) => utxos.length >= 2,
      );
      return { wallet, address };
    };

    const seller = await makeWallet();
    const buyer = await makeWallet();
    const network = await resolveNetwork(
      { network: "preview", provider: { kind: "yaci", url: indexerUrl, adminUrl } },
      provider,
    );

    const sellerContract = new VestMarketContract({ provider, network, wallet: seller.wallet });
    const buyerContract = new VestMarketContract({ provider, network, wallet: buyer.wallet });

    const deployed = await sellerContract.deploySettings({
      feeBps: 250,
      treasuryAddress: seller.address,
      adminAddressOrCredential: seller.address,
      updateDelayMs: 1000,
    });
    await deployed.built.sign();
    await deployed.built.submit();
    await confirmed(provider, deployed.built.txHash);

    const settingsUtxo = (
      await provider.fetchAddressUTxOs(deployed.scripts.settingsAddress)
    )[0]!;

    const nowMs = Date.now();
    const locked = await sellerContract.lockVestingPosition({
      initialHolderAddress: seller.address,
      startTimeMs: nowMs - 20_000,
      endTimeMs: nowMs + 25_000,
      recoveryTimeMs: nowMs + 120_000,
      vestedPolicy: "",
      vestedAssetNameHex: "",
      totalAmount: 40_000_000n,
    });
    await locked.built.sign();
    await locked.built.submit();
    await confirmed(provider, locked.built.txHash);

    const core = sellerContract.getCoreAddresses();
    const vestingUtxo = (await provider.fetchAddressUTxOs(core.linearVestingAddress))
      .find(u => u.input.txHash === locked.built.txHash)!;
    const sellerNft = (await provider.fetchAddressUTxOs(seller.address)).find((u) =>
      u.output.amount.some((a) => a.unit === locked.scripts.rightUnit),
    )!;

    const listTx = await sellerContract.listRightNft({
      settingsPolicyId: deployed.scripts.settingsPolicyId,
      nftUtxo: sellerNft,
      rightPolicyId: locked.scripts.rightPolicyId,
      priceNum: 20_000_000n,
      priceDen: 1n,
      vestingUtxoRef: vestingUtxo.input,
    });
    await listTx.sign();
    await listTx.submit();
    await confirmed(provider, listTx.txHash);

    const listingUtxo = (
      await provider.fetchAddressUTxOs(deployed.scripts.marketAddress)
    ).find(u => u.input.txHash === listTx.txHash)!;
    const buyTx = await buyerContract.buyListing({
      settingsPolicyId: deployed.scripts.settingsPolicyId,
      settingsUtxo,
      listingUtxo,
    });
    await buyTx.sign();
    await buyTx.submit();
    await confirmed(provider, buyTx.txHash);

    const buyerNft = (await provider.fetchAddressUTxOs(buyer.address)).find((u) =>
      u.output.amount.some((a) => a.unit === locked.scripts.rightUnit),
    )!;
    const claimTx = await buyerContract.claimVesting({
      vestingUtxo,
      rightPolicyId: locked.scripts.rightPolicyId,
      holderNftUtxo: buyerNft,
      validFromMs: nowMs - 5_000,
    });
    await claimTx.sign();
    await claimTx.submit();
    await confirmed(provider, claimTx.txHash);
    const continuation = (await provider.fetchAddressUTxOs(core.linearVestingAddress))
      .find(u => u.input.txHash === claimTx.txHash);
    expect(continuation).toBeDefined();
    const right = (await provider.fetchAddressUTxOs(buyer.address)).find(u =>
      u.input.txHash === claimTx.txHash &&
      u.output.amount.some(a => a.unit === locked.scripts.rightUnit));
    expect(right).toBeDefined();
    const finalFrom = nowMs + 26_000;
    await poll(() => provider.get("blocks/latest"), b => Number(b.time)*1000 >= finalFrom);
    const final = await buyerContract.claimVesting({
      vestingUtxo: continuation!,
      rightPolicyId: locked.scripts.rightPolicyId,
      holderNftUtxo: right!,
      validFromMs: finalFrom,
    });
    await final.sign();
    await final.submit();
    await confirmed(provider, final.txHash);
    const remaining = await provider.fetchAddressUTxOs(core.linearVestingAddress);
    expect(remaining.some(u => [claimTx.txHash, final.txHash].includes(u.input.txHash))).toBe(false);
    const payouts = await provider.fetchAddressUTxOs(buyer.address);
    expect(payouts.some(u => u.input.txHash === final.txHash &&
      u.output.amount.some(a => a.unit === locked.scripts.rightUnit && a.quantity === "1"))).toBe(true);
  }, 180_000);
});
