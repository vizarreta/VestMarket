import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const NETWORKS = new Set(["preview", "preprod", "mainnet"]);

export function parseDotenv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function loadMergedEnv(repoRoot, baseEnv = process.env) {
  const merged = { ...baseEnv };
  const candidates = [
    resolve(repoRoot, "off-chain", ".env.local"),
    resolve(repoRoot, "off-chain", ".env"),
    resolve(repoRoot, ".env"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const parsed = parseDotenv(readFileSync(file, "utf-8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (merged[k] === undefined || merged[k] === "") {
        merged[k] = v;
      }
    }
  }
  return merged;
}

export function resolveFrontendConfig(env, options = {}) {
  const indexerUrl = (env.INDEXER_URL ?? "").trim();
  const yaciAdminUrl = (env.YACI_ADMIN_URL ?? "").trim();
  const demeterApiKey = (env.DEMETER_API_KEY ?? "").trim();
  const explicitBlockfrostUrl = (env.BLOCKFROST_URL ?? "").trim();
  const blockfrostProjectId = (env.BLOCKFROST_PROJECT_ID ?? "").trim();

  const rawNetwork = (
    options.networkOverride ??
    env.FRONTEND_NETWORK ??
    (options.preferPreprod ? "preprod" : undefined) ??
    env.CARDANO_NETWORK ??
    "preprod"
  )
    .trim()
    .toLowerCase();
  const network = NETWORKS.has(rawNetwork) ? rawNetwork : "preprod";

  if (indexerUrl) {
    return {
      providerKind: "yaci",
      network: NETWORKS.has((env.CARDANO_NETWORK ?? "").trim().toLowerCase())
        ? env.CARDANO_NETWORK.trim().toLowerCase()
        : "preview",
      ready: true,
      upstreamBaseUrl: indexerUrl.replace(/\/+$/, ""),
      upstreamHeaders: {},
      yaciAdminUpstreamUrl: yaciAdminUrl ? yaciAdminUrl.replace(/\/+$/, "") : null,
      clientProviderUrl: "/api/yaci",
      clientYaciAdminUrl: yaciAdminUrl ? "/api/yaci-admin" : null,
      missingReason: null,
    };
  }

  let upstreamBaseUrl = null;
  const upstreamHeaders = {};
  if (explicitBlockfrostUrl) {
    upstreamBaseUrl = explicitBlockfrostUrl.replace(/\/+$/, "");
    if (blockfrostProjectId) {
      upstreamHeaders.project_id = blockfrostProjectId;
    } else if (demeterApiKey) {
      upstreamHeaders.project_id = demeterApiKey;
    }
  } else if (demeterApiKey) {
    upstreamBaseUrl = `https://cardano-${network}.blockfrost-m1.dmtr.host/api/v0`;
    upstreamHeaders.project_id = demeterApiKey;
  } else if (blockfrostProjectId) {
    upstreamBaseUrl = `https://cardano-${network}.blockfrost.io/api/v0`;
    upstreamHeaders.project_id = blockfrostProjectId;
  }

  return {
    providerKind: "blockfrost",
    network,
    ready: Boolean(upstreamBaseUrl),
    upstreamBaseUrl,
    upstreamHeaders,
    yaciAdminUpstreamUrl: null,
    clientProviderUrl: "/api/blockfrost",
    clientYaciAdminUrl: null,
    missingReason: upstreamBaseUrl
      ? null
      : "Configure DEMETER_API_KEY in off-chain/.env.local or start Yaci DevKit (INDEXER_URL in .env) to submit or query live chain UTxOs.",
    missingReasonCode: upstreamBaseUrl ? null : "MISSING_PROVIDER_CONFIG",
  };
}

export function loadManifest(repoRoot, network) {
  const candidates = [
    resolve(repoRoot, "blueprint", `deployments.${network}.json`),
    resolve(repoRoot, "blueprint", "deployments.preprod.json"),
  ];
  let deployment = null;
  let deploymentFile = null;
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      deployment = JSON.parse(readFileSync(path, "utf-8"));
      deploymentFile = path;
      break;
    } catch {
      // Ignore malformed optional manifest
    }
  }

  const blueprintPath = resolve(repoRoot, "blueprint", "plutus.json");
  let blueprintValidators = 0;
  if (existsSync(blueprintPath)) {
    try {
      const parsed = JSON.parse(readFileSync(blueprintPath, "utf-8"));
      blueprintValidators = Array.isArray(parsed.validators)
        ? parsed.validators.length
        : 0;
    } catch {
      blueprintValidators = 0;
    }
  }

  return {
    hasBlueprint: blueprintValidators > 0,
    blueprintValidators,
    deploymentFile,
    deployment,
  };
}
