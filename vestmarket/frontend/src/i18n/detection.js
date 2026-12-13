import {
  DEFAULT_LANGUAGE,
  FALLBACK_LANGUAGE,
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY,
  SUPPORTED_LANGUAGES,
} from "./config.js";

const LANGUAGE_MAP = new Map([
  ["es", "es"],
  ["en", "en"],
  ["pt-br", "pt-BR"],
  ["pt", "pt-BR"],
]);

/**
 * Attempts to map an arbitrary BCP-47 tag (e.g. "es-PE", "pt_PT", "en-GB")
 * to a supported VestMarket locale ("es" | "en" | "pt-BR"), or null if unsupported.
 */
export function tryNormalizeLanguage(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned || cleaned.length > 64) return null;

  const direct = LANGUAGE_MAP.get(cleaned);
  if (direct) return direct;

  const base = cleaned.split("-")[0];
  return LANGUAGE_MAP.get(base) ?? null;
}

/**
 * Normalizes any input language tag into a supported VestMarket locale,
 * returning FALLBACK_LANGUAGE ("es") when unknown or invalid.
 */
export function normalizeLanguage(raw) {
  return tryNormalizeLanguage(raw) ?? FALLBACK_LANGUAGE;
}

function getDefaultStorage() {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function getDefaultNavigator() {
  try {
    if (typeof globalThis !== "undefined" && "navigator" in globalThis) {
      return globalThis.navigator;
    }
  } catch {
    return null;
  }
  return null;
}

export function safeReadStoredLanguage(storage = getDefaultStorage(), key = STORAGE_KEY) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    const raw = storage.getItem(key);
    const valid = tryNormalizeLanguage(raw);
    if (valid) return valid;

    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      const legacyVal = tryNormalizeLanguage(storage.getItem(legacyKey));
      if (legacyVal) return legacyVal;
    }
    return null;
  } catch {
    return null;
  }
}

export function safePersistLanguage(
  language,
  storage = getDefaultStorage(),
  key = STORAGE_KEY,
) {
  const normalized = tryNormalizeLanguage(language);
  if (!normalized || !SUPPORTED_LANGUAGES.includes(normalized)) return false;
  if (!storage || typeof storage.setItem !== "function") return false;
  try {
    storage.setItem(key, normalized);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the initial language using strict priority:
 * 1. Stored user preference (vestmarket.language.v1)
 * 2. Browser preferred languages (navigator.languages / navigator.language)
 * 3. Spanish default/fallback ("es")
 */
export function detectLanguage({ storage, navigatorObj } = {}) {
  const resolvedStorage = storage === undefined ? getDefaultStorage() : storage;
  const resolvedNavigator = navigatorObj === undefined ? getDefaultNavigator() : navigatorObj;

  const stored = safeReadStoredLanguage(resolvedStorage);
  if (stored) return stored;

  if (resolvedNavigator) {
    const candidates = Array.isArray(resolvedNavigator.languages) && resolvedNavigator.languages.length > 0
      ? resolvedNavigator.languages
      : resolvedNavigator.language
        ? [resolvedNavigator.language]
        : [];

    for (const candidate of candidates) {
      const match = tryNormalizeLanguage(candidate);
      if (match) return match;
    }
  }

  return DEFAULT_LANGUAGE;
}
