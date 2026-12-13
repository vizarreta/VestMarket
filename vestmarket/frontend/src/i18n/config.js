export const DEFAULT_LANGUAGE = "es";
export const FALLBACK_LANGUAGE = "es";
export const STORAGE_KEY = "vestmarket.language.v1";
export const LEGACY_STORAGE_KEYS = ["vestmarket.lang", "vestmarket.locale"];

export const NAMESPACES = [
  "common",
  "navigation",
  "marketplace",
  "portfolio",
  "vesting",
  "wallet",
  "settings",
  "activity",
  "notifications",
  "errors",
];

export const LANGUAGE_META = Object.freeze({
  es: {
    code: "es",
    shortLabel: "ES",
    label: "Español",
    nativeName: "Español",
    regionalLocale: "es-PE",
    decimalSeparator: ".",
    groupSeparator: ",",
  },
  en: {
    code: "en",
    shortLabel: "EN",
    label: "English",
    nativeName: "English",
    regionalLocale: "en-US",
    decimalSeparator: ".",
    groupSeparator: ",",
  },
  "pt-BR": {
    code: "pt-BR",
    shortLabel: "PT-BR",
    label: "Português (Brasil)",
    nativeName: "Português (Brasil)",
    regionalLocale: "pt-BR",
    decimalSeparator: ",",
    groupSeparator: ".",
  },
});

export const SUPPORTED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_META));

export const REGIONAL_LOCALES = Object.freeze({
  es: "es-PE",
  en: "en-US",
  "pt-BR": "pt-BR",
});
