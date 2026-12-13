import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { loadManifest, parseDotenv, resolveFrontendConfig } from "../lib/config.mjs";
import { createAppServer } from "../server.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "..", "..");

test("resolveFrontendConfig routes Demeter Blockfrost cleanly and prefers Yaci INDEXER_URL when set", () => {
  const preprod = resolveFrontendConfig({
    CARDANO_NETWORK: "preprod",
    DEMETER_API_KEY: "secret_demeter_key_123",
  });
  assert.equal(preprod.providerKind, "blockfrost");
  assert.equal(preprod.network, "preprod");
  assert.equal(preprod.ready, true);
  assert.equal(
    preprod.upstreamBaseUrl,
    "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
  );
  assert.equal(preprod.clientProviderUrl, "/api/blockfrost");

  const yaci = resolveFrontendConfig({
    CARDANO_NETWORK: "preview",
    INDEXER_URL: "http://localhost:8080/api/v1/",
    YACI_ADMIN_URL: "http://localhost:10000",
    DEMETER_API_KEY: "ignored_when_yaci_active",
  });
  assert.equal(yaci.providerKind, "yaci");
  assert.equal(yaci.upstreamBaseUrl, "http://localhost:8080/api/v1");
  assert.equal(yaci.yaciAdminUpstreamUrl, "http://localhost:10000");
  assert.equal(yaci.clientProviderUrl, "/api/yaci");

  const unconfigured = resolveFrontendConfig({ CARDANO_NETWORK: "preprod" });
  assert.equal(unconfigured.ready, false);
  assert.equal(unconfigured.upstreamBaseUrl, null);
  assert.ok(unconfigured.missingReason);
});

test("parseDotenv strips comments and surrounding quotes", () => {
  const parsed = parseDotenv(`
# comment
CARDANO_NETWORK="preprod"
DEMETER_API_KEY='dmtr_abc'
EMPTY=
`);
  assert.equal(parsed.CARDANO_NETWORK, "preprod");
  assert.equal(parsed.DEMETER_API_KEY, "dmtr_abc");
  assert.equal(parsed.EMPTY, "");
});

test("HTTP proxy redacts DEMETER_API_KEY from /api/config and forwards /api/blockfrost safely", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "vm-fe-test-"));
  const distDir = join(tempRoot, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "index.html"), "<html><body>VestMarket</body></html>");

  const capturedCalls = [];
  const mockFetch = async (url, init) => {
    capturedCalls.push({ url, method: init.method, headers: init.headers });
    return new Response(JSON.stringify({ mocked: true, path: url }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const secretKey = "dmtr_super_secret_do_not_expose";
  const server = createAppServer({
    repoRoot,
    distDir,
    env: { CARDANO_NETWORK: "preprod", DEMETER_API_KEY: secretKey },
    fetchImpl: mockFetch,
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const configRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(configRes.status, 200);
    const configText = await configRes.text();
    assert.ok(!configText.includes(secretKey), "Secret API key leaked in /api/config");
    const cfg = JSON.parse(configText);
    assert.equal(cfg.network, "preprod");
    assert.equal(cfg.ready, true);
    assert.equal(cfg.providerUrl, "/api/blockfrost");

    const proxyRes = await fetch(`${baseUrl}/api/blockfrost/epochs/latest/parameters`);
    assert.equal(proxyRes.status, 200);
    assert.equal(capturedCalls.length, 1);
    assert.equal(
      capturedCalls[0].url,
      "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/epochs/latest/parameters",
    );
    assert.equal(capturedCalls[0].headers.project_id, secretKey);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes("VestMarket"));
  } finally {
    await new Promise((resolveClose) => {
      server.closeAllConnections?.();
      server.close(resolveClose);
    });
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("HTTP proxy returns graceful 503 when DEMETER_API_KEY is missing", async () => {
  const server = createAppServer({
    repoRoot,
    env: { CARDANO_NETWORK: "preprod" },
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/blockfrost/blocks/latest`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.ok(String(body.error).includes("DEMETER_API_KEY"));
  } finally {
    await new Promise((resolveClose) => {
      server.closeAllConnections?.();
      server.close(resolveClose);
    });
  }
});

test("helpers module evaluates OTC discount and implied yield cleanly", async () => {
  const helpers = await import("../src/helpers.ts");
  assert.equal(helpers.adaInputToLovelace("12.5"), 12_500_000n);
  assert.throws(() => helpers.adaInputToLovelace("-5"));
  assert.deepEqual(helpers.parseSeedInput(`${"ab".repeat(32)}#3`), {
    txHash: "ab".repeat(32),
    outputIndex: 3,
  });

  const now = 1_700_000_000_000;
  const offer = helpers.evaluateOtcOffer({
    priceNum: 75_000_000n,
    priceDen: 1n,
    feeBps: 250,
    remainingLocked: 100_000_000n,
    isAda: true,
    spotPricePerUnitLovelace: 1,
    nowMs: now,
    endTimeMs: now + 90 * 86_400_000,
  });
  assert.equal(offer.askPriceLovelace, 75_000_000n);
  assert.equal(offer.protocolFeeLovelace, 1_875_000n);
  assert.equal(offer.sellerNetLovelace, 73_125_000n);
  assert.ok(Math.abs(offer.metrics.discountPct - 25) < 1e-6);
  assert.ok(Math.abs(offer.metrics.impliedReturnPct - 33.333333) < 1e-3);
});

test("only prefill settings from a matching live deployment", async () => {
  const { matchesDeployment } = await import("../src/helpers.ts");
  assert.equal(matchesDeployment("preprod", null), false);
  assert.equal(matchesDeployment("preprod", {network:"preprod",dryRun:true}), false);
  assert.equal(matchesDeployment("preprod", {network:"preview",dryRun:false}), false);
  assert.equal(matchesDeployment("preprod", {network:"preprod",dryRun:false}), true);
});

test("loadManifest degrades cleanly when blueprint directory is empty", () => {
  const emptyRoot = mkdtempSync(join(tmpdir(), "vm-empty-"));
  try {
    const manifest = loadManifest(emptyRoot, "preprod");
    assert.equal(manifest.hasBlueprint, false);
    assert.equal(manifest.blueprintValidators, 0);
    assert.equal(manifest.deployment, null);
  } finally {
    rmSync(emptyRoot, { recursive: true, force: true });
  }
});
