import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { config as loadDotenv } from "dotenv";

import {
  getBundledValidators,
  hasBundledBlueprint,
  SETTINGS_TOKEN_NAME_HEX,
  VestMarketContract,
} from "./contract.js";
import { createVestMarketContractFromEnv, loadEnv, topupOnDevnet } from "./node.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

export type DeploymentManifest = {
  network: string;
  deployedAtIso: string | null;
  dryRun: boolean;
  validators: {
    linearVesting: {
      hash: string;
      address: string;
      bytes: number;
      refTxHash?: string;
      refOutputIndex?: number;
    };
    unspendable: {
      hash: string;
      address: string;
      bytes: number;
    };
    settings?: {
      seedTxHash: string;
      seedOutputIndex: number;
      policyId: string;
      assetNameHex: string;
      address: string;
      bytes: number;
      utxoTxHash?: string;
      utxoOutputIndex?: number;
      refTxHash?: string;
      refOutputIndex?: number;
      feeBps: number;
      treasuryAddress: string;
      updateDelayMs: number;
    };
    vestingMarket?: {
      hash: string;
      address: string;
      bytes: number;
      refTxHash?: string;
      refOutputIndex?: number;
    };
    vestingRightNft: {
      bytes: number;
      parameterizedBy: string[];
    };
    vestingClaimRouter: {
      bytes: number;
      parameterizedBy: string[];
    };
  };
};

async function waitForTx(
  fetchUtxos: (txHash: string) => Promise<unknown[]>,
  txHash: string,
  tries = 60,
): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const utxos = await fetchUtxos(txHash);
      if (utxos.length > 0) return;
    } catch {
      // not indexed yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for confirmation of tx ${txHash}`);
}

async function main(): Promise<void> {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Run `just build` first.");
  }

  for (const path of [
    resolve(repoRoot, ".env"),
    resolve(repoRoot, "off-chain", ".env.local"),
    resolve(repoRoot, "off-chain", ".env"),
  ]) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const dryRun = process.argv.includes("--dry-run");
  const networkArgIndex = process.argv.indexOf("--network");
  const cliNetwork =
    networkArgIndex !== -1 && process.argv[networkArgIndex + 1]
      ? process.argv[networkArgIndex + 1]!.trim()
      : undefined;
  if (cliNetwork) process.env.CARDANO_NETWORK = cliNetwork;

  const v = getBundledValidators();
  const networkName =
    cliNetwork ?? (dryRun ? "preprod" : (process.env.CARDANO_NETWORK ?? "preprod").trim() || "preprod");
  const feeBps = Number(process.env.VESTMARKET_FEE_BPS ?? "250");
  const updateDelayMs = Number(process.env.VESTMARKET_UPDATE_DELAY_MS ?? "300000");

  if (dryRun) {
    const offline = new VestMarketContract({
      network: networkName === "mainnet" ? "mainnet" : networkName === "preview" ? "preview" : "preprod",
      wallet: undefined as never,
    });
    const core = offline.getCoreAddresses();
    const manifest: DeploymentManifest = {
      network: networkName,
      deployedAtIso: null,
      dryRun: true,
      validators: {
        linearVesting: {
          hash: core.linearVestingHash,
          address: core.linearVestingAddress,
          bytes: v.linearVesting.length / 2,
        },
        unspendable: {
          hash: core.unspendableHash,
          address: core.unspendableAddress,
          bytes: v.unspendable.length / 2,
        },
        vestingRightNft: {
          bytes: v.vestingRightNft.length / 2,
          parameterizedBy: ["seed_utxo"],
        },
        vestingClaimRouter: {
          bytes: v.vestingClaimRouter.length / 2,
          parameterizedBy: ["right_policy_id", "right_asset_name"],
        },
      },
    };
    const outPath = resolve(repoRoot, "blueprint", `deployments.${networkName}.json`);
    if (existsSync(outPath) && JSON.parse(readFileSync(outPath, "utf8")).dryRun === false) {
      throw new Error("Refusing to overwrite a live deployment manifest with a dry run.");
    }
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`Dry-run manifest written to ${outPath}`);
    console.log(`  linear_vesting address: ${core.linearVestingAddress}`);
    console.log(`  unspendable address:    ${core.unspendableAddress}`);
    return;
  }

  const envResult = loadEnv([
    resolve(repoRoot, ".env"),
    resolve(repoRoot, "off-chain", ".env.local"),
    resolve(repoRoot, "off-chain", ".env"),
  ]);
  if (!envResult.ok) {
    throw new Error(
      `Missing live deployment config: ${envResult.missing.join(", ")}. ` +
        "Copy off-chain/.env.example to off-chain/.env.local and fill DEMETER_API_KEY + MNEMONIC (or run with --dry-run).",
    );
  }

  if (envResult.env.network !== "preprod" || envResult.env.provider.kind !== "blockfrost") {
    throw new Error("Deployment requires Preprod and no local indexer.");
  }
  const { contract, wallet, provider } = await createVestMarketContractFromEnv({
    env: envResult.env,
  });
  const deployerAddress = await wallet.getChangeAddress();
  const treasuryAddress =
    (process.env.VESTMARKET_TREASURY_ADDRESS ?? "").trim() || deployerAddress;

  await topupOnDevnet(provider, deployerAddress, "10000");

  // Deterministic seed selection: sort wallet UTxOs lexicographically by txHash#outputIndex
  const walletUtxos = await wallet.getUtxos();
  if (walletUtxos.length === 0) {
    throw new Error(`Deployer wallet ${deployerAddress} has no UTxOs. Fund it first.`);
  }
  const sortedUtxos = [...walletUtxos].sort((a, b) =>
    `${a.input.txHash}#${a.input.outputIndex}`.localeCompare(
      `${b.input.txHash}#${b.input.outputIndex}`,
    ),
  );
  const seedUtxo = sortedUtxos[0]!;

  console.log(`Deploying VestMarket Settings singleton on ${envResult.env.network}...`);
  const { built: settingsTx, seed, scripts } = await contract.deploySettings({
    feeBps,
    treasuryAddress,
    adminAddressOrCredential: deployerAddress,
    updateDelayMs,
    seedUtxo,
  });
  await settingsTx.sign();
  await settingsTx.submit();
  console.log(`  Settings tx submitted: ${settingsTx.txHash}`);
  await waitForTx((h) => provider.fetchUTxOs(h), settingsTx.txHash);

  const settingsOutputs = await provider.fetchUTxOs(settingsTx.txHash);
  const settingsOut = settingsOutputs.find(
    (u) => u.output.address === scripts.settingsAddress,
  );

  console.log("Publishing reference scripts to unspendable address...");
  const refTx = await contract.publishReferenceScripts({ settingsSeed: seed });
  await refTx.sign();
  await refTx.submit();
  console.log(`  Reference scripts tx submitted: ${refTx.txHash}`);
  await waitForTx((h) => provider.fetchUTxOs(h), refTx.txHash);

  const core = contract.getCoreAddresses();
  const manifest: DeploymentManifest = {
    network: envResult.env.network,
    deployedAtIso: new Date().toISOString(),
    dryRun: false,
    validators: {
      linearVesting: {
        hash: core.linearVestingHash,
        address: core.linearVestingAddress,
        bytes: v.linearVesting.length / 2,
        refTxHash: refTx.txHash,
        refOutputIndex: 0,
      },
      unspendable: {
        hash: core.unspendableHash,
        address: core.unspendableAddress,
        bytes: v.unspendable.length / 2,
      },
      settings: {
        seedTxHash: seed.txHash,
        seedOutputIndex: seed.outputIndex,
        policyId: scripts.settingsPolicyId,
        assetNameHex: SETTINGS_TOKEN_NAME_HEX,
        address: scripts.settingsAddress,
        bytes: v.settings.length / 2,
        utxoTxHash: settingsTx.txHash,
        utxoOutputIndex: settingsOut?.input.outputIndex ?? 0,
        refTxHash: refTx.txHash,
        refOutputIndex: 2,
        feeBps,
        treasuryAddress,
        updateDelayMs,
      },
      vestingMarket: {
        hash: scripts.marketHash,
        address: scripts.marketAddress,
        bytes: v.vestingMarket.length / 2,
        refTxHash: refTx.txHash,
        refOutputIndex: 1,
      },
      vestingRightNft: {
        bytes: v.vestingRightNft.length / 2,
        parameterizedBy: ["seed_utxo"],
      },
      vestingClaimRouter: {
        bytes: v.vestingClaimRouter.length / 2,
        parameterizedBy: ["right_policy_id", "right_asset_name"],
      },
    },
  };

  const outPath = resolve(repoRoot, "blueprint", `deployments.${envResult.env.network}.json`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Deployment manifest written to ${outPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
