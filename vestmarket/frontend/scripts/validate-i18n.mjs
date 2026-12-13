import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { NAMESPACES, SUPPORTED_LANGUAGES } from "../src/i18n/config.js";

const here = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(here, "..");
const localesDir = resolve(frontendDir, "src", "i18n", "locales");

function extractVars(str) {
  const vars = [];
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    vars.push(m[1]);
  }
  return [...new Set(vars)].sort();
}

function findDuplicateJsonKeys(rawText) {
  const duplicates = [];
  const seen = new Set();
  // Top-level keys in flat locale JSON files: match `"key" :` after start of object or comma
  const re = /(?:^|[{,])\s*"((?:[^"\\]|\\.)*)"\s*:/gm;
  let m;
  while ((m = re.exec(rawText)) !== null) {
    const key = m[1];
    if (seen.has(key)) duplicates.push(key);
    else seen.add(key);
  }
  return duplicates;
}

function collectReferencedKeys(files) {
  const referenced = new Map();
  const addRef = (key, file) => {
    if (!key || !key.includes(":")) return;
    if (!referenced.has(key)) referenced.set(key, []);
    referenced.get(key).push(file);
  };

  for (const rel of files) {
    const abs = resolve(frontendDir, rel);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, "utf-8");

    const tCallRe = /\bt\(\s*["']([a-zA-Z0-9_-]+:[a-zA-Z0-9_.-]+)["']/g;
    let m;
    while ((m = tCallRe.exec(text)) !== null) {
      addRef(m[1], rel);
    }

    const attrRe = /data-i18n(?:-[a-z-]+)?=["']([a-zA-Z0-9_-]+:[a-zA-Z0-9_.-]+)["']/g;
    while ((m = attrRe.exec(text)) !== null) {
      addRef(m[1], rel);
    }

    const propKeyRe = /(?:titleKey|key)\s*:\s*["']([a-zA-Z0-9_-]+:[a-zA-Z0-9_.-]+)["']/g;
    while ((m = propKeyRe.exec(text)) !== null) {
      addRef(m[1], rel);
    }
  }
  return referenced;
}

export function validateI18nDictionaries() {
  const issues = [];
  const loaded = {};
  let invalidJsonCount = 0;

  for (const lng of SUPPORTED_LANGUAGES) {
    loaded[lng] = {};
    const dir = resolve(localesDir, lng);
    if (!existsSync(dir)) {
      invalidJsonCount++;
      issues.push(`Missing locale directory: ${lng}`);
      continue;
    }

    const extraFiles = readdirSync(dir).filter(
      (f) => f.endsWith(".json") && !NAMESPACES.includes(f.replace(/\.json$/, "")),
    );
    for (const extra of extraFiles) {
      issues.push(`Unexpected extra namespace file in ${lng}: ${extra}`);
    }

    for (const ns of NAMESPACES) {
      const filePath = resolve(dir, `${ns}.json`);
      if (!existsSync(filePath)) {
        invalidJsonCount++;
        issues.push(`Missing dictionary file: ${lng}/${ns}.json`);
        continue;
      }
      const raw = readFileSync(filePath, "utf-8");
      const dupes = findDuplicateJsonKeys(raw);
      for (const d of dupes) {
        invalidJsonCount++;
        issues.push(`Duplicate key "${d}" in ${lng}/${ns}.json`);
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          invalidJsonCount++;
          issues.push(`Root JSON must be an object in ${lng}/${ns}.json`);
          continue;
        }
        loaded[lng][ns] = parsed;
      } catch (err) {
        invalidJsonCount++;
        issues.push(`Invalid JSON in ${lng}/${ns}.json: ${err.message}`);
      }
    }
  }

  const refLng = "es";
  const refKeys = new Map();
  let emptyValues = 0;
  let invalidVars = 0;
  let incompletePlurals = 0;
  let typeMismatches = 0;
  let pendingMarkers = 0;

  for (const ns of NAMESPACES) {
    const dict = loaded[refLng]?.[ns] ?? {};
    for (const [k, v] of Object.entries(dict)) {
      const fullKey = `${ns}:${k}`;
      if (typeof v !== "string") {
        typeMismatches++;
        issues.push(`Reference value type mismatch at ${refLng}/${fullKey}`);
        continue;
      }
      if (!v.trim()) {
        emptyValues++;
        issues.push(`Empty value at ${refLng}/${fullKey}`);
      }
      if (/\b(TODO|FIXME|TBD)\b/i.test(v)) {
        pendingMarkers++;
        issues.push(`Pending placeholder marker in ${refLng}/${fullKey}`);
      }
      refKeys.set(fullKey, { value: v, vars: extractVars(v) });
    }

    // Plural completeness check in reference dictionary
    for (const k of Object.keys(dict)) {
      if (k.endsWith("_one")) {
        const other = `${k.slice(0, -4)}_other`;
        if (!(other in dict)) {
          incompletePlurals++;
          issues.push(`Incomplete plural in ${refLng}/${ns}: missing "${other}"`);
        }
      } else if (k.endsWith("_other")) {
        const one = `${k.slice(0, -6)}_one`;
        if (!(one in dict)) {
          incompletePlurals++;
          issues.push(`Incomplete plural in ${refLng}/${ns}: missing "${one}"`);
        }
      }
    }
  }

  let missingKeysTotal = 0;
  let extraKeysTotal = 0;
  const coverage = {};

  for (const lng of SUPPORTED_LANGUAGES) {
    let validTranslated = 0;
    for (const [fullKey, ref] of refKeys.entries()) {
      const [ns, k] = fullKey.split(":");
      const dict = loaded[lng]?.[ns];
      if (!dict || !(k in dict)) {
        missingKeysTotal++;
        issues.push(`Missing key in ${lng}: ${fullKey}`);
        continue;
      }
      const val = dict[k];
      if (typeof val !== "string") {
        typeMismatches++;
        issues.push(`Incompatible value type in ${lng}/${fullKey}`);
        continue;
      }
      if (!val.trim()) {
        emptyValues++;
        issues.push(`Empty value in ${lng}/${fullKey}`);
        continue;
      }
      if (/\b(TODO|FIXME|TBD)\b/i.test(val)) {
        pendingMarkers++;
        issues.push(`Pending translation marker in ${lng}/${fullKey}`);
      }
      const vars = extractVars(val);
      if (JSON.stringify(vars) !== JSON.stringify(ref.vars)) {
        invalidVars++;
        issues.push(
          `Variable mismatch in ${lng}/${fullKey}: expected [${ref.vars.join(",")}], got [${vars.join(",")}]`,
        );
        continue;
      }
      validTranslated++;
    }

    for (const ns of NAMESPACES) {
      const dict = loaded[lng]?.[ns] ?? {};
      for (const k of Object.keys(dict)) {
        const fullKey = `${ns}:${k}`;
        if (!refKeys.has(fullKey)) {
          extraKeysTotal++;
          issues.push(`Extra key not in reference (${refLng}): ${lng}/${fullKey}`);
        }
      }
      for (const k of Object.keys(dict)) {
        if (k.endsWith("_one") && !(`${k.slice(0, -4)}_other` in dict)) {
          incompletePlurals++;
          issues.push(`Incomplete plural in ${lng}/${ns}: missing "${k.slice(0, -4)}_other"`);
        } else if (k.endsWith("_other") && !(`${k.slice(0, -6)}_one` in dict)) {
          incompletePlurals++;
          issues.push(`Incomplete plural in ${lng}/${ns}: missing "${k.slice(0, -6)}_one"`);
        }
      }
    }

    const total = refKeys.size;
    coverage[lng] = {
      translated: validTranslated,
      total,
      pct: total > 0 ? Math.round((validTranslated / total) * 100) : 100,
    };
  }

  // Verify every key referenced by UI source files exists in reference dictionaries
  const referenced = collectReferencedKeys([
    "demo.html",
    "index.html",
    "src/demo.js",
    "src/main.ts",
    "src/market.js",
    "src/i18n/index.js",
    "src/i18n/language-selector.js",
  ]);
  let nonexistentRefs = 0;
  for (const [key, files] of referenced.entries()) {
    if (refKeys.has(key)) continue;
    // Allow plural base keys (key_one + key_other)
    if (refKeys.has(`${key}_one`) && refKeys.has(`${key}_other`)) continue;
    nonexistentRefs++;
    issues.push(`Reference to unknown translation key "${key}" in ${files.join(", ")}`);
  }

  const passed =
    missingKeysTotal === 0 &&
    extraKeysTotal === 0 &&
    emptyValues === 0 &&
    invalidVars === 0 &&
    invalidJsonCount === 0 &&
    incompletePlurals === 0 &&
    typeMismatches === 0 &&
    pendingMarkers === 0 &&
    nonexistentRefs === 0;

  return {
    passed,
    coverage,
    counts: {
      totalReferenceKeys: refKeys.size,
      missingKeys: missingKeysTotal,
      extraKeys: extraKeysTotal,
      emptyValues,
      invalidVariables: invalidVars,
      invalidJson: invalidJsonCount,
      incompletePlurals,
      typeMismatches,
      pendingMarkers,
      nonexistentRefs,
    },
    issues,
  };
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const report = validateI18nDictionaries();
  console.log("========================================");
  console.log("VESTMARKET INTERNATIONALIZATION REPORT");
  console.log("========================================");
  console.log("");
  console.log(`Spanish          ${report.coverage.es?.pct ?? 0}% (${report.coverage.es?.translated ?? 0}/${report.coverage.es?.total ?? 0})`);
  console.log(`English          ${report.coverage.en?.pct ?? 0}% (${report.coverage.en?.translated ?? 0}/${report.coverage.en?.total ?? 0})`);
  console.log(`Portuguese       ${report.coverage["pt-BR"]?.pct ?? 0}% (${report.coverage["pt-BR"]?.translated ?? 0}/${report.coverage["pt-BR"]?.total ?? 0})`);
  console.log("");
  console.log(`Missing keys       ${report.counts.missingKeys}`);
  console.log(`Extra keys         ${report.counts.extraKeys}`);
  console.log(`Empty values       ${report.counts.emptyValues}`);
  console.log(`Invalid variables  ${report.counts.invalidVariables}`);
  console.log(`Invalid JSON       ${report.counts.invalidJson}`);
  console.log(`Incomplete plurals ${report.counts.incompletePlurals}`);
  console.log(`Unknown refs       ${report.counts.nonexistentRefs}`);
  console.log("");
  if (report.issues.length > 0) {
    console.error("Issues detected:");
    for (const issue of report.issues) {
      console.error(`  - ${issue}`);
    }
    console.log("");
  }
  console.log(`RESULT: ${report.passed ? "PASS" : "FAIL"}`);
  if (!report.passed) {
    process.exit(1);
  }
}
