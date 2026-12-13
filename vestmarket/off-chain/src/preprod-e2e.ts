import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { MeshWallet } from "@meshsdk/core";

import {
  getUtxoQuantity,
  hasBundledBlueprint,
  SETTINGS_TOKEN_NAME_HEX,
  VestMarketContract,
} from "./contract.js";
import {
  ChainProvider,
  createProvider,
  loadEnv,
  resolveNetwork,
  topupOnDevnet,
} from "./node.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  tries = 60,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (utxos.length > 0) return;
    } catch {
      // Not indexed yet
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`Timed out waiting for confirmation of tx ${txHash}`);
}

async function waitForTimeMs(targetMs: number): Promise<void> {
  const remaining = targetMs - Date.now();
  if (remaining > 0) {
    console.log(`Waiting ${Math.ceil(remaining / 1000)}s for vesting accrual...`);
    await new Promise((r) => setTimeout(r, remaining));
  }
}

async function main(): Promise<void> {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Run `just build` first.");
  }

  const checkOnly = process.argv.includes("--check");

  const envResult = loadEnv([
    resolve(repoRoot, ".env"),
    resolve(repoRoot, "off-chain", ".env.local"),
    resolve(repoRoot, "off-chain", ".env"),
  ]);
  const buyerMnemonic = (process.env.MNEMONIC_BUYER ?? "").trim();

  if (!envResult.ok || !buyerMnemonic) {
    const missing = [
      ...(envResult.ok ? [] : envResult.missing),
      ...(!buyerMnemonic ? ["MNEMONIC_BUYER"] : []),
    ];
    throw new Error(
      `Missing Preprod E2E configuration: ${missing.join(", ")}. ` +
        "Set DEMETER_API_KEY, MNEMONIC (wallet A / seller), and MNEMONIC_BUYER (wallet B / buyer) in off-chain/.env.local (funded with tADA on Preprod).",
    );
  }

  const env = envResult.env;
  if (env.network !== "preprod" || env.provider.kind !== "blockfrost") {
    throw new Error("Preprod E2E requires Preprod and no local indexer.");
  }
  const provider = createProvider(env.provider);
  const networkInput = await resolveNetwork(env, provider);

  const sellerWallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await sellerWallet.init();

  const buyerWallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: buyerMnemonic.split(/\s+/) },
  });
  await buyerWallet.init();

  const sellerAddress = await sellerWallet.getChangeAddress();
  const buyerAddress = await buyerWallet.getChangeAddress();

  if (checkOnly) {
    console.log("Preprod two-wallet configuration ready:");
    console.log(`  Network: ${env.network} (${env.provider.kind})`);
    console.log(`  Seller:  ${sellerAddress}`);
    console.log(`  Buyer:   ${buyerAddress}`);
    return;
  }

  const seller = new VestMarketContract({
    provider,
    network: networkInput,
    wallet: sellerWallet,
  });
  const buyer = new VestMarketContract({
    provider,
    network: networkInput,
    wallet: buyerWallet,
  });

  await topupOnDevnet(provider, sellerAddress, "10000");
  await topupOnDevnet(provider, buyerAddress, "10000");

  const sellerUtxos = await sellerWallet.getUtxos();
  const buyerUtxos = await buyerWallet.getUtxos();
  if (sellerUtxos.length === 0 || buyerUtxos.length === 0) {
    throw new Error(
      `Fund both wallets on ${env.network} first (seller=${sellerAddress}, buyer=${buyerAddress}).`,
    );
  }

  // 1. Deploy fresh Settings (or reuse deployed manifest settingsSeed if live)
  let settingsPolicyId: string;
  let settingsAddress: string;
  let deploySettingsTxHash: string | null = null;
  const manifestPath = resolve(repoRoot, "blueprint", `deployments.${env.network}.json`);
  const existingManifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf-8"))
    : null;
  if (
    existingManifest &&
    !existingManifest.dryRun &&
    existingManifest.validators?.settings?.policyId &&
    existingManifest.validators?.settings?.address
  ) {
    settingsPolicyId = existingManifest.validators.settings.policyId;
    settingsAddress = existingManifest.validators.settings.address;
    console.log(`Reusing Settings policy ${settingsPolicyId}`);
  } else {
    console.log("Deploying Settings singleton...");
    const dep = await seller.deploySettings({
      feeBps: 250,
      treasuryAddress: sellerAddress,
      adminAddressOrCredential: sellerAddress,
      updateDelayMs: 300_000,
    });
    await dep.built.sign();
    await dep.built.submit();
    deploySettingsTxHash = dep.built.txHash;
    await waitForTx(provider, deploySettingsTxHash);
    settingsPolicyId = dep.scripts.settingsPolicyId;
    settingsAddress = dep.scripts.settingsAddress;
    console.log(`  Settings deployed: ${deploySettingsTxHash}`);
  }

  const settingsUtxo = (await provider.fetchAddressUTxOs(settingsAddress)).find(
    (u) =>
      getUtxoQuantity(u, settingsPolicyId + SETTINGS_TOKEN_NAME_HEX) === 1n &&
      Boolean(u.output.plutusData),
  );
  if (!settingsUtxo) {
    throw new Error(`Could not locate Settings UTxO at ${settingsAddress}`);
  }

  // 2. Wallet A locks 10 ADA vesting linearly over 3 minutes, holding VEST_RIGHT NFT
  const startMs = Date.now() - 30_000;
  const endMs = startMs + 180_000;
  const recoveryMs = endMs + 180_000;
  console.log("Wallet A locking 10 ADA linear vesting position...");
  const locked = await seller.lockVestingPosition({
    lockerAddress: sellerAddress,
    initialHolderAddress: sellerAddress,
    startTimeMs: startMs,
    endTimeMs: endMs,
    recoveryTimeMs: recoveryMs,
    vestedPolicy: "",
    vestedAssetNameHex: "",
    totalAmount: 10_000_000n,
  });
  await locked.built.sign();
  await locked.built.submit();
  await waitForTx(provider, locked.built.txHash);
  console.log(`  Locked tx: ${locked.built.txHash}`);

  const core = seller.getCoreAddresses();
  const vestingUtxo = (await provider.fetchUTxOs(locked.built.txHash)).find(
    (u) => u.output.address === core.linearVestingAddress,
  );
  const sellerNftUtxo = (await provider.fetchUTxOs(locked.built.txHash)).find(
    (u) => getUtxoQuantity(u, locked.scripts.rightUnit) === 1n,
  );
  if (!vestingUtxo || !sellerNftUtxo) {
    throw new Error("Could not find locked vesting UTxO or minted VEST_RIGHT NFT");
  }

  // 3. Wallet A lists the VEST_RIGHT NFT for 6 ADA OTC
  console.log("Wallet A listing VEST_RIGHT NFT on vesting_market for 6 ADA...");
  const listTx = await seller.listRightNft({
    settingsPolicyId,
    nftUtxo: sellerNftUtxo,
    rightPolicyId: locked.scripts.rightPolicyId,
    priceNum: 6_000_000n,
    priceDen: 1n,
    vestingUtxoRef: vestingUtxo.input,
    sellerAddress,
  });
  await listTx.sign();
  await listTx.submit();
  await waitForTx(provider, listTx.txHash);
  console.log(`  Listed tx: ${listTx.txHash}`);

  const sScripts = seller.getSettingsScripts({
    txHash: vestingUtxo.input.txHash,
    outputIndex: 0,
  });
  void sScripts;
  const listingUtxo = (await provider.fetchUTxOs(listTx.txHash)).find((u) =>
    Boolean(u.output.plutusData),
  );
  if (!listingUtxo) {
    throw new Error("Listing UTxO not found in listing transaction outputs");
  }

  // 4. Wallet B buys the VEST_RIGHT NFT from vesting_market
  console.log("Wallet B purchasing VEST_RIGHT NFT...");
  const buyTx = await buyer.buyListing({
    settingsPolicyId,
    settingsUtxo,
    listingUtxo,
    buyerAddress,
  });
  await buyTx.sign();
  await buyTx.submit();
  await waitForTx(provider, buyTx.txHash);
  console.log(`  Purchased tx: ${buyTx.txHash}`);

  const buyerNftUtxo = (await provider.fetchUTxOs(buyTx.txHash)).find(
    (u) =>
      u.output.address === buyerAddress &&
      getUtxoQuantity(u, locked.scripts.rightUnit) === 1n,
  );
  if (!buyerNftUtxo) {
    throw new Error("Buyer NFT UTxO not found in purchase outputs");
  }

  // 5. Wallet B claims unlocked portion via withdraw-0 router
  await waitForTimeMs(startMs + 60_000);
  console.log("Wallet B claiming vested ADA via withdraw-0 router...");
  const claimTx = await buyer.claimVesting({
    vestingUtxo,
    rightPolicyId: locked.scripts.rightPolicyId,
    holderNftUtxo: buyerNftUtxo,
    validFromMs: Math.max(startMs + 15_000, Date.now() - 20_000),
  });
  await claimTx.sign();
  await claimTx.submit();
  await waitForTx(provider, claimTx.txHash);
  console.log(`  Claimed tx: ${claimTx.txHash}`);

  const report = {
    network: env.network,
    completedAtIso: new Date().toISOString(),
    sellerAddress,
    buyerAddress,
    settingsPolicyId,
    rightPolicyId: locked.scripts.rightPolicyId,
    transactions: {
      deploySettings: deploySettingsTxHash,
      lockVesting: locked.built.txHash,
      listRightNft: listTx.txHash,
      buyListing: buyTx.txHash,
      claimVesting: claimTx.txHash,
    },
  };

  const outPath = resolve(repoRoot, "blueprint", `e2e.${env.network}.json`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`Preprod two-wallet E2E report written to ${outPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
