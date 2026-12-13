import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadManifest,
  loadMergedEnv,
  resolveFrontendConfig,
} from "./lib/config.mjs";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readBodyBuffer(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function forwardProxyRequest(req, res, targetUrl, extraHeaders = {}, fetchImpl = fetch) {
  const method = req.method ?? "GET";
  const headers = {};
  for (const key of ["content-type", "accept"]) {
    const val = req.headers[key];
    if (typeof val === "string") headers[key] = val;
  }
  Object.assign(headers, extraHeaders);

  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await readBodyBuffer(req) : undefined;

  try {
    const upstream = await fetchImpl(targetUrl, {
      method,
      headers,
      body: hasBody && body.length > 0 ? body : undefined,
    });
    const arrayBuf = await upstream.arrayBuffer();
    const resHeaders = {
      "content-type":
        upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
      "cache-control": "no-store",
    };
    res.writeHead(upstream.status, resHeaders);
    res.end(Buffer.from(arrayBuf));
  } catch (err) {
    sendJson(res, 502, {
      error: "Upstream Cardano provider request failed",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

export function createAppServer(options = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = options.repoRoot ?? resolve(here, "..");
  const distDir = options.distDir ?? resolve(here, "dist");
  const fetchImpl = options.fetchImpl ?? fetch;

  const getRuntimeConfig = () => {
    const env = options.env ?? loadMergedEnv(repoRoot);
    return resolveFrontendConfig(env, {
      networkOverride: options.networkOverride,
      preferPreprod: options.preferPreprod,
    });
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    const cfg = getRuntimeConfig();

    if (pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, network: cfg.network, providerKind: cfg.providerKind });
    }

    if (pathname === "/api/config") {
      const manifest = loadManifest(repoRoot, cfg.network);
      // Intentionally omit upstreamBaseUrl and upstreamHeaders so DEMETER_API_KEY
      // stays strictly on the server side.
      return sendJson(res, 200, {
        providerKind: cfg.providerKind,
        network: cfg.network,
        ready: cfg.ready,
        providerUrl: cfg.clientProviderUrl,
        yaciAdminUrl: cfg.clientYaciAdminUrl,
        missingReason: cfg.missingReason,
        missingReasonCode: cfg.missingReasonCode ?? null,
        manifest,
      });
    }

    if (pathname === "/api/manifest") {
      return sendJson(res, 200, loadManifest(repoRoot, cfg.network));
    }

    if (pathname.startsWith("/api/blockfrost")) {
      if (cfg.providerKind !== "blockfrost" || !cfg.upstreamBaseUrl) {
        return sendJson(res, 503, {
          error:
            cfg.missingReason ??
            "Blockfrost / Demeter proxy is unavailable on this configuration.",
        });
      }
      const suffix = pathname.slice("/api/blockfrost".length);
      const target = `${cfg.upstreamBaseUrl}${suffix}${url.search}`;
      return forwardProxyRequest(req, res, target, cfg.upstreamHeaders, fetchImpl);
    }

    if (pathname.startsWith("/api/yaci-admin")) {
      if (cfg.providerKind !== "yaci" || !cfg.yaciAdminUpstreamUrl) {
        return sendJson(res, 503, { error: "Yaci Admin endpoint not configured." });
      }
      const suffix = pathname.slice("/api/yaci-admin".length);
      const target = `${cfg.yaciAdminUpstreamUrl}${suffix}${url.search}`;
      return forwardProxyRequest(req, res, target, {}, fetchImpl);
    }

    if (pathname.startsWith("/api/yaci")) {
      if (cfg.providerKind !== "yaci" || !cfg.upstreamBaseUrl) {
        return sendJson(res, 503, { error: "Yaci indexer URL not configured." });
      }
      const suffix = pathname.slice("/api/yaci".length);
      const target = `${cfg.upstreamBaseUrl}${suffix}${url.search}`;
      return forwardProxyRequest(req, res, target, {}, fetchImpl);
    }

    // Serve static files cleanly inside distDir
    const home = !cfg.ready && existsSync(resolve(distDir, "demo.html"))
      ? "demo.html" : "index.html";
    const relPath = pathname === "/" ? home : pathname.replace(/^\/+/, "");
    const safePath = resolve(distDir, relPath);
    if (!safePath.startsWith(resolve(distDir))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!existsSync(safePath)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = extname(safePath);
    res.writeHead(200, {
      "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(readFileSync(safePath));
  });
}

function parseCliArgs(argv) {
  const networkIdx = argv.indexOf("--network");
  const networkOverride =
    networkIdx !== -1 && argv[networkIdx + 1] ? argv[networkIdx + 1] : undefined;
  const preferPreprod = argv.includes("--prefer-preprod");
  const portIdx = argv.indexOf("--port");
  const port =
    portIdx !== -1 && argv[portIdx + 1]
      ? Number(argv[portIdx + 1])
      : Number(process.env.FRONTEND_PORT ?? "3000");
  return {
    networkOverride,
    preferPreprod,
    port: Number.isFinite(port) && port > 0 ? port : 3000,
  };
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, "..");
  const { networkOverride, preferPreprod, port } = parseCliArgs(process.argv.slice(2));
  const server = createAppServer({ repoRoot, networkOverride, preferPreprod });

  const env = loadMergedEnv(repoRoot);
  const cfg = resolveFrontendConfig(env, { networkOverride, preferPreprod });

  server.listen(port, "127.0.0.1", () => {
    console.log(`VestMarket frontend running at http://127.0.0.1:${port}`);
    console.log(`  Network:  ${cfg.network}`);
    console.log(
      `  Provider: ${cfg.providerKind} proxy (${cfg.ready ? "configured" : "read-only — missing DEMETER_API_KEY"})`,
    );
    if (cfg.missingReason) {
      console.log(`  Note:     ${cfg.missingReason}`);
    }
  });
}
