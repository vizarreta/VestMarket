import {
  getBundledValidators,
  hasBundledBlueprint,
  VestMarketContract,
} from "./contract.js";
import {
  createVestMarketContractFromEnv,
  loadEnv,
  topupOnDevnet,
} from "./node.js";

function printStatus(): void {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log("Build on-chain first:  just build-on-chain");
    return;
  }

  const v = getBundledValidators();
  const offline = new VestMarketContract({
    network: "preprod",
    wallet: undefined as never,
  });
  const core = offline.getCoreAddresses();

  console.log("Bundled VestMarket blueprint:");
  console.log(`  linear_vesting       (spend):    ${v.linearVesting.length / 2} bytes (${core.linearVestingAddress})`);
  console.log(`  settings             (mint/sp):  ${v.settings.length / 2} bytes`);
  console.log(`  vesting_right_nft    (mint):     ${v.vestingRightNft.length / 2} bytes`);
  console.log(`  vesting_claim_router (withdraw): ${v.vestingClaimRouter.length / 2} bytes`);
  console.log(`  vesting_market       (spend):    ${v.vestingMarket.length / 2} bytes`);
  console.log(`  unspendable          (spend):    ${v.unspendable.length / 2} bytes (${core.unspendableAddress})`);
  console.log("");

  const env = loadEnv();
  if (env.ok) {
    console.log(`Environment ready (${env.env.network}, ${env.env.provider.kind}).`);
    console.log("Commands:");
    console.log("  npm run deploy:preprod -- --dry-run");
    console.log("  npm run deploy:preprod");
  } else {
    console.log("To submit transactions, configure:");
    for (const key of env.missing) console.log(`  - ${key}`);
  }
}

async function lockAdaPosition(
  lovelaceStr: string,
  durationMinutesStr: string,
): Promise<void> {
  const envResult = loadEnv();
  if (!envResult.ok) {
    throw new Error(`Missing configuration: ${envResult.missing.join(", ")}`);
  }
  const { contract, wallet, provider } = await createVestMarketContractFromEnv({
    env: envResult.env,
  });
  const holder = await wallet.getChangeAddress();
  await topupOnDevnet(provider, holder, "10000");

  const now = Date.now();
  const durationMs = Number(durationMinutesStr) * 60_000;
  const { built, seed, scripts } = await contract.lockVestingPosition({
    initialHolderAddress: holder,
    startTimeMs: now,
    endTimeMs: now + durationMs,
    recoveryTimeMs: now + durationMs * 2,
    vestedPolicy: "",
    vestedAssetNameHex: "",
    totalAmount: BigInt(lovelaceStr),
  });
  await built.sign();
  await built.submit();

  console.log("Locked linear vesting position:");
  console.log(`  txHash:        ${built.txHash}`);
  console.log(`  rightSeed:     ${seed.txHash}#${seed.outputIndex}`);
  console.log(`  rightPolicyId: ${scripts.rightPolicyId}`);
  console.log(`  routerHash:    ${scripts.routerHash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case undefined:
    case "status":
      printStatus();
      break;
    case "lock-ada":
      if (args.length < 2) {
        throw new Error("usage: lock-ada <lovelace> <durationMinutes>");
      }
      await lockAdaPosition(args[0]!, args[1]!);
      break;
    default:
      throw new Error(`Unknown command "${command}". Use: status | lock-ada`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
