import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(here, "..");
const repoRoot = resolve(frontendDir, "..");
const distDir = resolve(frontendDir, "dist");

async function loadEsbuild() {
  const candidates = [
    resolve(frontendDir, "node_modules", "esbuild", "lib", "main.js"),
    resolve(repoRoot, "off-chain", "node_modules", "esbuild", "lib", "main.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href);
      return mod.default ?? mod;
    }
  }
  throw new Error(
    "esbuild not found in frontend/node_modules or off-chain/node_modules. Run `just build-off-chain` first.",
  );
}

function makeBrowserPlugin() {
  const offChainModules = resolve(repoRoot, "off-chain", "node_modules");
  const bufferEntry = resolve(offChainModules, "buffer", "index.js");
  const processEntry = resolve(offChainModules, "process", "browser.js");
  const blueprintJsonPath = resolve(repoRoot, "blueprint", "plutus.json");
  const generatedTsPath = resolve(repoRoot, "off-chain", "src", "blueprint.generated.ts");

  return {
    name: "vestmarket-browser-shims",
    setup(build) {
      build.onResolve({ filter: /^\.\/blueprint\.generated\.js$/ }, (args) => {
        if (existsSync(generatedTsPath)) {
          return { path: generatedTsPath };
        }
        return { path: "virtual:blueprint", namespace: "vestmarket-virtual" };
      });

      build.onLoad({ filter: /.*/, namespace: "vestmarket-virtual" }, () => {
        if (existsSync(blueprintJsonPath)) {
          const json = readFileSync(blueprintJsonPath, "utf-8");
          return {
            contents: `export const bundledBlueprint = ${json};`,
            loader: "js",
          };
        }
        return {
          contents: "export const bundledBlueprint = null;",
          loader: "js",
        };
      });

      build.onResolve({ filter: /^(node:)?(buffer|process)$/ }, (args) => {
        const modName = args.path.replace(/^node:/, "");
        if (modName === "buffer" && existsSync(bufferEntry)) {
          return { path: bufferEntry };
        }
        if (modName === "process" && existsSync(processEntry)) {
          return { path: processEntry };
        }
        return undefined;
      });

      build.onResolve({ filter: /^(node:)?events$/ }, () => ({
        path: "virtual:events",
        namespace: "vestmarket-events",
      }));

      build.onLoad({ filter: /.*/, namespace: "vestmarket-events" }, () => ({
        contents: `
export class EventEmitter {
  constructor() { this._events = Object.create(null); }
  on(name, fn) { (this._events[name] ||= []).push(fn); return this; }
  addListener(name, fn) { return this.on(name, fn); }
  once(name, fn) { const w = (...a) => { this.off(name, w); fn(...a); }; return this.on(name, w); }
  off(name, fn) { this._events[name] = (this._events[name] || []).filter((f) => f !== fn); return this; }
  removeListener(name, fn) { return this.off(name, fn); }
  emit(name, ...args) { const list = this._events[name] || []; for (const fn of [...list]) fn(...args); return list.length > 0; }
}
EventEmitter.EventEmitter = EventEmitter;
export default EventEmitter;
`,
        loader: "js",
      }));

      build.onResolve({ filter: /^(node:)?crypto$/ }, () => ({
        path: "virtual:crypto",
        namespace: "vestmarket-crypto",
      }));

      build.onLoad({ filter: /.*/, namespace: "vestmarket-crypto" }, () => ({
        contents: `
import { Buffer } from "buffer";
export function randomBytes(size) {
  const bytes = new Uint8Array(size);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes);
}
export function pbkdf2Sync() {
  throw new Error("Synchronous pbkdf2Sync is only used by mnemonic wallets, not CIP-30 browser wallets.");
}
export function createHash() {
  throw new Error("Node createHash is unavailable in browser bundle.");
}
export default { randomBytes, pbkdf2Sync, createHash };
`,
        loader: "js",
      }));

      // Avoid bundling offline Node/UPLC evaluator internals if referenced indirectly
      build.onResolve(
        {
          filter:
            /^(node:)?(fs|path|os|stream|http|https|zlib|url|net|tls|child_process)$/,
        },
        (args) => ({
          path: `stub:${args.path}`,
          namespace: "vestmarket-empty-stub",
        }),
      );

      build.onLoad({ filter: /.*/, namespace: "vestmarket-empty-stub" }, () => ({
        contents: "export default {};",
        loader: "js",
      }));
    },
  };
}

async function main() {
  mkdirSync(distDir, { recursive: true });
  copyFileSync(resolve(frontendDir, "demo.html"), resolve(distDir, "demo.html"));
  copyFileSync(resolve(frontendDir, "src", "demo.css"), resolve(distDir, "demo.css"));
  const esbuild = await loadEsbuild();

  const injectBanner = `
import { Buffer as __NodeBuffer } from "buffer";
import __process from "process";
if (typeof globalThis.Buffer === "undefined") globalThis.Buffer = __NodeBuffer;
if (typeof globalThis.process === "undefined") globalThis.process = __process;
if (typeof globalThis.global === "undefined") globalThis.global = globalThis;
`;
  const bannerPath = resolve(distDir, "_polyfills.mjs");
  writeFileSync(bannerPath, injectBanner);

  const nodePaths = [
    resolve(frontendDir, "node_modules"),
    resolve(repoRoot, "off-chain", "node_modules"),
  ].filter((p) => existsSync(p));

  const demoResult = await esbuild.build({
    entryPoints: [resolve(frontendDir, "src", "demo.js")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    sourcemap: true,
    minify: true,
    outfile: resolve(distDir, "demo.js"),
    nodePaths,
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    logLevel: "warning",
  });

  if (demoResult.errors.length > 0) {
    process.exit(1);
  }

  const result = await esbuild.build({
    entryPoints: [resolve(frontendDir, "src", "main.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    sourcemap: true,
    minify: true,
    outfile: resolve(distDir, "app.js"),
    nodePaths,
    inject: [bannerPath],
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    plugins: [makeBrowserPlugin()],
    logLevel: "warning",
  });

  copyFileSync(resolve(frontendDir, "index.html"), resolve(distDir, "index.html"));
  copyFileSync(
    resolve(frontendDir, "src", "styles.css"),
    resolve(distDir, "styles.css"),
  );

  if (result.errors.length > 0) {
    process.exit(1);
  }
  console.log("Built frontend bundle into frontend/dist/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
