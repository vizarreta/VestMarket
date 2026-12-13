import { FALLBACK_LANGUAGE, REGIONAL_LOCALES } from "./config.js";
import { normalizeLanguage } from "./detection.js";

function resolveLocale(language) {
  const code = normalizeLanguage(language ?? FALLBACK_LANGUAGE);
  return {
    language: code,
    locale: REGIONAL_LOCALES[code] ?? REGIONAL_LOCALES[FALLBACK_LANGUAGE],
  };
}

function getSeparators(locale) {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1234.5);
    const group = parts.find((p) => p.type === "group")?.value ?? ",";
    const decimal = parts.find((p) => p.type === "decimal")?.value ?? ".";
    return { group, decimal };
  } catch {
    return locale === "pt-BR"
      ? { group: ".", decimal: "," }
      : { group: ",", decimal: "." };
  }
}

function groupDigits(digitStr, groupSep) {
  return digitStr.replace(/\B(?=(\d{3})+(?!\d))/g, groupSep);
}

function formatBigIntFixed(rawValue, {
  decimals = 0,
  minFractionDigits = 0,
  maxFractionDigits = decimals,
  locale,
}) {
  const value = typeof rawValue === "bigint" ? rawValue : BigInt(rawValue);
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const { group, decimal } = getSeparators(locale);

  if (decimals <= 0) {
    return `${sign}${groupDigits(abs.toString(), group)}`;
  }

  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fracRaw = (abs % base).toString().padStart(decimals, "0");

  const capMax = Math.max(0, Math.min(decimals, maxFractionDigits));
  const capMin = Math.max(0, Math.min(capMax, minFractionDigits));

  let frac = fracRaw.slice(0, capMax);
  while (frac.length > capMin && frac.endsWith("0")) {
    frac = frac.slice(0, -1);
  }
  while (frac.length < capMin) {
    frac += "0";
  }

  const wholeGrouped = groupDigits(whole.toString(), group);
  return frac.length > 0 ? `${sign}${wholeGrouped}${decimal}${frac}` : `${sign}${wholeGrouped}`;
}

export function formatNumber(value, options = {}) {
  const { locale } = resolveLocale(options.language);
  const minimumFractionDigits = options.minimumFractionDigits ?? 0;
  const maximumFractionDigits = options.maximumFractionDigits ?? 2;

  if (typeof value === "bigint") {
    return formatBigIntFixed(value, {
      decimals: 0,
      minFractionDigits: 0,
      maxFractionDigits: 0,
      locale,
    });
  }

  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(num);
}

/**
 * Formats an ADA amount using the active regional separators without converting currencies.
 * Supports BigInt lovelace (`fromUnit: "lovelace"`, default for bigint) or numeric ADA (`fromUnit: "ada"`).
 */
export function formatADA(amount, options = {}) {
  const { locale } = resolveLocale(options.language);
  const fromUnit = options.fromUnit ?? (typeof amount === "bigint" ? "lovelace" : "ada");

  if (fromUnit === "lovelace") {
    const bigintVal = typeof amount === "bigint" ? amount : BigInt(Math.trunc(Number(amount)));
    const minimumFractionDigits = options.minimumFractionDigits ?? 2;
    const maximumFractionDigits = options.maximumFractionDigits ?? 6;
    const formatted = formatBigIntFixed(bigintVal, {
      decimals: 6,
      minFractionDigits: minimumFractionDigits,
      maxFractionDigits: maximumFractionDigits,
      locale,
    });
    return `${formatted} ADA`;
  }

  const formatted = formatNumber(amount, {
    language: options.language,
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
  });
  return `${formatted} ADA`;
}

/**
 * Formats an arbitrary token quantity respecting token decimals and BigInt precision.
 */
export function formatTokenAmount(amount, options = {}) {
  const { locale } = resolveLocale(options.language);
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 0;
  const symbol = options.symbol ? String(options.symbol).trim() : "";

  let formatted;
  if (typeof amount === "bigint" || (typeof amount === "string" && /^-?\d+$/.test(amount.trim()))) {
    const bigVal = typeof amount === "bigint" ? amount : BigInt(amount.trim());
    formatted = formatBigIntFixed(bigVal, {
      decimals,
      minFractionDigits: options.minimumFractionDigits ?? 0,
      maxFractionDigits: options.maximumFractionDigits ?? decimals,
      locale,
    });
  } else {
    formatted = formatNumber(amount, {
      language: options.language,
      minimumFractionDigits: options.minimumFractionDigits ?? 0,
      maximumFractionDigits: options.maximumFractionDigits ?? (decimals > 0 ? Math.min(decimals, 6) : 2),
    });
  }

  return symbol ? `${formatted} ${symbol}` : formatted;
}

/**
 * Formats a percentage value (where `25` means 25%) cleanly across locales.
 */
export function formatPercentage(percentValue, options = {}) {
  const { locale } = resolveLocale(options.language);
  const num = Number(percentValue);
  if (!Number.isFinite(num)) return "—";
  const minimumFractionDigits = options.minimumFractionDigits ?? 0;
  const maximumFractionDigits = options.maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(num / 100);
}

export function formatDate(input, options = {}) {
  const { locale } = resolveLocale(options.language);
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "—";
  const fmtOptions = {
    dateStyle: options.dateStyle ?? "long",
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  };
  return new Intl.DateTimeFormat(locale, fmtOptions).format(date);
}

export function formatDateTime(input, options = {}) {
  const { locale } = resolveLocale(options.language);
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "—";
  const fmtOptions = {
    dateStyle: options.dateStyle ?? "medium",
    timeStyle: options.includeTimeZoneName ? "long" : options.timeStyle ?? "short",
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  };
  return new Intl.DateTimeFormat(locale, fmtOptions).format(date);
}

const DURATION_UNITS = {
  es: { now: "ahora", d: "d", h: "h", m: "m", s: "s" },
  en: { now: "now", d: "d", h: "h", m: "m", s: "s" },
  "pt-BR": { now: "agora", d: "d", h: "h", m: "m", s: "s" },
};

export function formatDuration(ms, options = {}) {
  const { language } = resolveLocale(options.language);
  const u = DURATION_UNITS[language] ?? DURATION_UNITS.es;
  if (!Number.isFinite(ms) || ms <= 0) return u.now;
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}${u.d} ${hours}${u.h}`;
  if (hours > 0) return `${hours}${u.h} ${mins}${u.m}`;
  if (mins > 0) return `${mins}${u.m} ${secs}${u.s}`;
  return `${secs}${u.s}`;
}

/**
 * Formats a timestamp relative to `nowMs` using Intl.RelativeTimeFormat
 * ("hoy" / "mañana" / "ayer" / "hace 5 minutos" / "en 3 días" etc.).
 */
export function formatRelativeTime(targetMs, options = {}) {
  const { locale } = resolveLocale(options.language);
  const nowMs = options.nowMs ?? Date.now();
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

  if (options.unit === "day") {
    const diffDay = Math.round(diffSec / 86400);
    return rtf.format(diffDay, "day");
  }

  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, "minute");
  const diffHour = Math.round(diffSec / 3600);
  if (Math.abs(diffHour) < 24) return rtf.format(diffHour, "hour");
  const diffDay = Math.round(diffSec / 86400);
  return rtf.format(diffDay, "day");
}

/**
 * Validates and parses a user-entered regional decimal string into scaled BigInt units,
 * rejecting ambiguous cross-locale separators (e.g. "10,5" in en-US/es-PE or "10.5" in pt-BR).
 */
export function parseRegionalDecimalToScaledBigInt(raw, {
  language = FALLBACK_LANGUAGE,
  decimals = 6,
  allowZero = false,
} = {}) {
  if (typeof raw !== "string") {
    const err = new Error("INVALID_NUMBER_INPUT");
    err.code = "INVALID_NUMBER_INPUT";
    throw err;
  }
  const trimmed = raw.trim().replace(/\s+/g, "");
  if (!trimmed) {
    const err = new Error("INVALID_NUMBER_INPUT");
    err.code = "INVALID_NUMBER_INPUT";
    throw err;
  }

  const { language: code } = resolveLocale(language);
  const isPt = code === "pt-BR";
  const groupChar = isPt ? "." : ",";
  const decimalChar = isPt ? "," : ".";
  const wrongDecimalPattern = isPt ? /\.\d{1,2}$/ : /,\d{1,2}$/;

  if (wrongDecimalPattern.test(trimmed)) {
    const err = new Error("AMBIGUOUS_NUMBER_FORMAT");
    err.code = "AMBIGUOUS_NUMBER_FORMAT";
    throw err;
  }

  const escapedGroup = groupChar === "." ? "\\." : ",";
  const escapedDec = decimalChar === "." ? "\\." : ",";
  const groupedRegex = decimals > 0
    ? new RegExp(`^(?:\\d{1,3}(?:${escapedGroup}\\d{3})+|\\d+)(?:${escapedDec}\\d{1,${decimals}})?$`)
    : new RegExp(`^(?:\\d{1,3}(?:${escapedGroup}\\d{3})+|\\d+)$`);

  if (!groupedRegex.test(trimmed)) {
    const err = new Error("INVALID_REGIONAL_NUMBER");
    err.code = "INVALID_REGIONAL_NUMBER";
    throw err;
  }

  const normalized = trimmed
    .split(groupChar)
    .join("")
    .split(decimalChar);
  const wholePart = normalized[0] ?? "0";
  const fracPart = (normalized[1] ?? "").padEnd(decimals, "0");
  const scaled = BigInt(wholePart) * 10n ** BigInt(decimals) + (decimals > 0 ? BigInt(fracPart) : 0n);

  if ((!allowZero && scaled <= 0n) || scaled < 0n) {
    const err = new Error("NON_POSITIVE_NUMBER");
    err.code = "NON_POSITIVE_NUMBER";
    throw err;
  }
  return scaled;
}

export function parseRegionalAdaToLovelace(raw, language = FALLBACK_LANGUAGE) {
  return parseRegionalDecimalToScaledBigInt(raw, {
    language,
    decimals: 6,
    allowZero: false,
  });
}
