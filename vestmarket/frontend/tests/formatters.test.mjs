import assert from "node:assert/strict";
import test from "node:test";

import {
  formatADA,
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPercentage,
  formatRelativeTime,
  formatTokenAmount,
  parseRegionalAdaToLovelace,
  parseRegionalDecimalToScaledBigInt,
} from "../src/i18n/formatters.js";

test("formats ADA accurately across es (es-PE), en (en-US), and pt-BR", () => {
  assert.equal(formatADA(10000.5, { language: "es", fromUnit: "ada", minimumFractionDigits: 2 }), "10,000.50 ADA");
  assert.equal(formatADA(10000.5, { language: "en", fromUnit: "ada", minimumFractionDigits: 2 }), "10,000.50 ADA");
  assert.equal(formatADA(10000.5, { language: "pt-BR", fromUnit: "ada", minimumFractionDigits: 2 }), "10.000,50 ADA");

  // Exact lovelace BigInt formatting
  assert.equal(formatADA(10_000_500_000n, { language: "pt-BR", fromUnit: "lovelace" }), "10.000,50 ADA");
  assert.equal(formatADA(10_000_500_000n, { language: "es", fromUnit: "lovelace" }), "10,000.50 ADA");
});

test("preserves precision for BigInt quantities above Number.MAX_SAFE_INTEGER", () => {
  const hugeLovelace = 90_071_992_547_409_937_123n; // far above 2^53 - 1
  const esOut = formatADA(hugeLovelace, { language: "es", fromUnit: "lovelace" });
  const ptOut = formatADA(hugeLovelace, { language: "pt-BR", fromUnit: "lovelace" });
  assert.equal(esOut, "90,071,992,547,409.937123 ADA");
  assert.equal(ptOut, "90.071.992.547.409,937123 ADA");

  const tokenOut = formatTokenAmount(1234567890123456789012n, {
    decimals: 6,
    symbol: "INDY",
    language: "pt-BR",
  });
  assert.equal(tokenOut, "1.234.567.890.123.456,789012 INDY");
});

test("formats percentages cleanly per regional locale", () => {
  assert.ok(formatPercentage(25.5, { language: "es" }).includes("25.5"));
  assert.ok(formatPercentage(25.5, { language: "en" }).includes("25.5%"));
  assert.ok(formatPercentage(25.5, { language: "pt-BR" }).includes("25,5%"));
});

test("formats dates and relative times cleanly without shifting timestamps", () => {
  const jan15 = Date.UTC(2027, 0, 15, 12, 0, 0);
  assert.equal(formatDate(jan15, { language: "es", timeZone: "UTC" }), "15 de enero de 2027");
  assert.equal(formatDate(jan15, { language: "en", timeZone: "UTC" }), "January 15, 2027");
  assert.equal(formatDate(jan15, { language: "pt-BR", timeZone: "UTC" }), "15 de janeiro de 2027");

  const withTz = formatDateTime(jan15, {
    language: "es",
    timeZone: "UTC",
    includeTimeZoneName: true,
  });
  assert.ok(withTz.includes("UTC"));

  const now = 1_700_000_000_000;
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "es", unit: "day" }), "hoy");
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "en", unit: "day" }), "today");
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "pt-BR", unit: "day" }), "hoje");
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "es" }), "ahora");
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "en" }), "now");
  assert.equal(formatRelativeTime(now, { nowMs: now, language: "pt-BR" }), "agora");

  assert.equal(formatRelativeTime(now + 86_400_000, { nowMs: now, language: "en" }), "tomorrow");
  assert.equal(formatRelativeTime(now - 86_400_000, { nowMs: now, language: "en" }), "yesterday");
  assert.equal(formatRelativeTime(now - 5 * 60_000, { nowMs: now, language: "es" }), "hace 5 minutos");
  assert.equal(formatDuration(0, { language: "pt-BR" }), "agora");
  assert.equal(formatDuration(90_061_000, { language: "en" }), "1d 1h");
});

test("validates regional number inputs strictly and rejects cross-locale ambiguity", () => {
  assert.equal(parseRegionalAdaToLovelace("10,000.50", "es"), 10_000_500_000n);
  assert.equal(parseRegionalAdaToLovelace("10,000.50", "en"), 10_000_500_000n);
  assert.equal(parseRegionalAdaToLovelace("10.000,50", "pt-BR"), 10_000_500_000n);
  assert.equal(
    parseRegionalDecimalToScaledBigInt("42", { language: "pt-BR", decimals: 0 }),
    42n,
  );

  assert.throws(() => parseRegionalAdaToLovelace("10,5", "en"), { code: "AMBIGUOUS_NUMBER_FORMAT" });
  assert.throws(() => parseRegionalAdaToLovelace("10.000,50", "es"), { code: "AMBIGUOUS_NUMBER_FORMAT" });
  assert.throws(() => parseRegionalAdaToLovelace("10.5", "pt-BR"), { code: "AMBIGUOUS_NUMBER_FORMAT" });
  assert.throws(() => parseRegionalAdaToLovelace("10,000.50", "pt-BR"), { code: "AMBIGUOUS_NUMBER_FORMAT" });
  assert.throws(() => parseRegionalAdaToLovelace("0", "en"), { code: "NON_POSITIVE_NUMBER" });
  assert.equal(formatNumber(12345n, { language: "pt-BR" }), "12.345");
});
