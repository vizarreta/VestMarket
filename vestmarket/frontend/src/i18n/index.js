import i18next from "i18next";

import {
  DEFAULT_LANGUAGE,
  FALLBACK_LANGUAGE,
  LANGUAGE_META,
  NAMESPACES,
  REGIONAL_LOCALES,
  STORAGE_KEY,
  SUPPORTED_LANGUAGES,
} from "./config.js";
import {
  detectLanguage,
  normalizeLanguage,
  safePersistLanguage,
  safeReadStoredLanguage,
  tryNormalizeLanguage,
} from "./detection.js";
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
} from "./formatters.js";

import esCommon from "./locales/es/common.json" with { type: "json" };
import esNavigation from "./locales/es/navigation.json" with { type: "json" };
import esMarketplace from "./locales/es/marketplace.json" with { type: "json" };
import esPortfolio from "./locales/es/portfolio.json" with { type: "json" };
import esVesting from "./locales/es/vesting.json" with { type: "json" };
import esWallet from "./locales/es/wallet.json" with { type: "json" };
import esSettings from "./locales/es/settings.json" with { type: "json" };
import esActivity from "./locales/es/activity.json" with { type: "json" };
import esNotifications from "./locales/es/notifications.json" with { type: "json" };
import esErrors from "./locales/es/errors.json" with { type: "json" };

import enCommon from "./locales/en/common.json" with { type: "json" };
import enNavigation from "./locales/en/navigation.json" with { type: "json" };
import enMarketplace from "./locales/en/marketplace.json" with { type: "json" };
import enPortfolio from "./locales/en/portfolio.json" with { type: "json" };
import enVesting from "./locales/en/vesting.json" with { type: "json" };
import enWallet from "./locales/en/wallet.json" with { type: "json" };
import enSettings from "./locales/en/settings.json" with { type: "json" };
import enActivity from "./locales/en/activity.json" with { type: "json" };
import enNotifications from "./locales/en/notifications.json" with { type: "json" };
import enErrors from "./locales/en/errors.json" with { type: "json" };

import ptCommon from "./locales/pt-BR/common.json" with { type: "json" };
import ptNavigation from "./locales/pt-BR/navigation.json" with { type: "json" };
import ptMarketplace from "./locales/pt-BR/marketplace.json" with { type: "json" };
import ptPortfolio from "./locales/pt-BR/portfolio.json" with { type: "json" };
import ptVesting from "./locales/pt-BR/vesting.json" with { type: "json" };
import ptWallet from "./locales/pt-BR/wallet.json" with { type: "json" };
import ptSettings from "./locales/pt-BR/settings.json" with { type: "json" };
import ptActivity from "./locales/pt-BR/activity.json" with { type: "json" };
import ptNotifications from "./locales/pt-BR/notifications.json" with { type: "json" };
import ptErrors from "./locales/pt-BR/errors.json" with { type: "json" };

export const RESOURCES = {
  es: {
    common: esCommon,
    navigation: esNavigation,
    marketplace: esMarketplace,
    portfolio: esPortfolio,
    vesting: esVesting,
    wallet: esWallet,
    settings: esSettings,
    activity: esActivity,
    notifications: esNotifications,
    errors: esErrors,
  },
  en: {
    common: enCommon,
    navigation: enNavigation,
    marketplace: enMarketplace,
    portfolio: enPortfolio,
    vesting: enVesting,
    wallet: enWallet,
    settings: enSettings,
    activity: enActivity,
    notifications: enNotifications,
    errors: enErrors,
  },
  "pt-BR": {
    common: ptCommon,
    navigation: ptNavigation,
    marketplace: ptMarketplace,
    portfolio: ptPortfolio,
    vesting: ptVesting,
    wallet: ptWallet,
    settings: ptSettings,
    activity: ptActivity,
    notifications: ptNotifications,
    errors: ptErrors,
  },
};

export function createI18nService({ storage, navigatorObj, documentObj, titleKey } = {}) {
  const instance = i18next.createInstance();
  const listeners = new Set();
  let initialized = false;
  let activeTitleKey = titleKey ?? null;
  let activeLanguage = DEFAULT_LANGUAGE;

  const getDoc = () => {
    if (documentObj !== undefined) return documentObj;
    return typeof globalThis.document !== "undefined" ? globalThis.document : null;
  };

  function syncDocumentMetadata() {
    const doc = getDoc();
    if (!doc) return;
    if (doc.documentElement) {
      doc.documentElement.lang = activeLanguage;
    }
    if (activeTitleKey) {
      const translatedTitle = translate(activeTitleKey);
      if (translatedTitle && translatedTitle !== activeTitleKey) {
        doc.title = translatedTitle;
      }
    }
  }

  function init(initOptions = {}) {
    const targetStorage = initOptions.storage !== undefined ? initOptions.storage : storage;
    const targetNav = initOptions.navigatorObj !== undefined ? initOptions.navigatorObj : navigatorObj;
    if (initOptions.titleKey !== undefined) {
      activeTitleKey = initOptions.titleKey;
    }

    const detected = initOptions.lng
      ? normalizeLanguage(initOptions.lng)
      : detectLanguage({ storage: targetStorage, navigatorObj: targetNav });

    activeLanguage = detected;

    try {
      instance.init({
        resources: RESOURCES,
        lng: detected,
        fallbackLng: FALLBACK_LANGUAGE,
        supportedLngs: [...SUPPORTED_LANGUAGES],
        defaultNS: "common",
        ns: [...NAMESPACES],
        initImmediate: false,
        returnNull: false,
        returnEmptyString: false,
        interpolation: {
          escapeValue: false,
        },
      });
      initialized = true;
    } catch {
      initialized = false;
    }

    syncDocumentMetadata();
    return activeLanguage;
  }

  function getLanguage() {
    if (initialized && instance.language) {
      return normalizeLanguage(instance.language);
    }
    return activeLanguage;
  }

  function setLanguage(nextLng, options = {}) {
    const normalized = normalizeLanguage(nextLng);
    const targetStorage = options.storage !== undefined ? options.storage : storage;
    activeLanguage = normalized;

    if (!initialized) {
      init({ lng: normalized, storage: targetStorage });
    } else if (instance.language !== normalized) {
      try {
        instance.changeLanguage(normalized);
      } catch {
        // Ignore transient i18next errors so UI never blocks
      }
    }

    if (options.persist !== false) {
      safePersistLanguage(normalized, targetStorage);
    }

    syncDocumentMetadata();

    for (const cb of [...listeners]) {
      try {
        cb(normalized);
      } catch {
        // Never allow one subscriber failure to break other UI updates
      }
    }
    return normalized;
  }

  function translate(key, variables = {}) {
    if (!initialized) {
      init();
    }
    try {
      const out = instance.t(key, variables);
      if (typeof out === "string" && out.length > 0) return out;
    } catch {
      // Fallback below
    }
    return String(key);
  }

  function setDocumentTitleKey(nextTitleKey) {
    activeTitleKey = nextTitleKey;
    syncDocumentMetadata();
  }

  function applyDomTranslations(root) {
    const doc = getDoc();
    const scope = root ?? doc;
    if (!scope || typeof scope.querySelectorAll !== "function") return;

    syncDocumentMetadata();

    for (const node of scope.querySelectorAll("[data-i18n]")) {
      const key = node.getAttribute("data-i18n");
      if (key) node.textContent = translate(key);
    }
    for (const node of scope.querySelectorAll("[data-i18n-placeholder]")) {
      const key = node.getAttribute("data-i18n-placeholder");
      if (key) node.setAttribute("placeholder", translate(key));
    }
    for (const node of scope.querySelectorAll("[data-i18n-aria-label]")) {
      const key = node.getAttribute("data-i18n-aria-label");
      if (key) node.setAttribute("aria-label", translate(key));
    }
    for (const node of scope.querySelectorAll("[data-i18n-title]")) {
      const key = node.getAttribute("data-i18n-title");
      if (key) node.setAttribute("title", translate(key));
    }
  }

  function onLanguageChange(callback) {
    if (typeof callback !== "function") return () => {};
    listeners.add(callback);
    return () => listeners.delete(callback);
  }

  return {
    init,
    getLanguage,
    getActiveLanguage: getLanguage,
    getRegionalLocale: (lng) => REGIONAL_LOCALES[normalizeLanguage(lng ?? getLanguage())],
    getLanguageMeta: (lng) => LANGUAGE_META[normalizeLanguage(lng ?? getLanguage())],
    setLanguage,
    changeLanguage: setLanguage,
    t: translate,
    setDocumentTitleKey,
    applyDomTranslations,
    onLanguageChange,
    formatNumber: (v, opts = {}) => formatNumber(v, { language: getLanguage(), ...opts }),
    formatADA: (v, opts = {}) => formatADA(v, { language: getLanguage(), ...opts }),
    formatTokenAmount: (v, opts = {}) => formatTokenAmount(v, { language: getLanguage(), ...opts }),
    formatPercentage: (v, opts = {}) => formatPercentage(v, { language: getLanguage(), ...opts }),
    formatDate: (v, opts = {}) => formatDate(v, { language: getLanguage(), ...opts }),
    formatDateTime: (v, opts = {}) => formatDateTime(v, { language: getLanguage(), ...opts }),
    formatDuration: (v, opts = {}) => formatDuration(v, { language: getLanguage(), ...opts }),
    formatRelativeTime: (v, opts = {}) => formatRelativeTime(v, { language: getLanguage(), ...opts }),
    parseRegionalDecimalToScaledBigInt: (raw, opts = {}) =>
      parseRegionalDecimalToScaledBigInt(raw, { language: getLanguage(), ...opts }),
    parseRegionalAdaToLovelace: (raw, lng) =>
      parseRegionalAdaToLovelace(raw, lng ?? getLanguage()),
  };
}

export const defaultI18n = createI18nService();

export const initI18n = (opts) => defaultI18n.init(opts);
export const getLanguage = () => defaultI18n.getLanguage();
export const getActiveLanguage = () => defaultI18n.getActiveLanguage();
export const setLanguage = (lng, opts) => defaultI18n.setLanguage(lng, opts);
export const changeLanguage = setLanguage;
export const t = (key, vars) => defaultI18n.t(key, vars);
export const onLanguageChange = (cb) => defaultI18n.onLanguageChange(cb);
export const applyDomTranslations = (root) => defaultI18n.applyDomTranslations(root);
export const setDocumentTitleKey = (key) => defaultI18n.setDocumentTitleKey(key);
export const getRegionalLocale = (lng) => defaultI18n.getRegionalLocale(lng);
export const getLanguageMeta = (lng) => defaultI18n.getLanguageMeta(lng);

const CODE_TO_ERROR_KEY = {
  INVALID_ADA_AMOUNT: "errors:invalidAdaAmount",
  AMBIGUOUS_NUMBER_FORMAT: "errors:ambiguousNumberFormat",
  INVALID_REGIONAL_NUMBER: "errors:invalidRegionalNumber",
  INVALID_NUMBER_INPUT: "errors:invalidRegionalNumber",
  NON_POSITIVE_NUMBER: "errors:priceFractionPositive",
  INVALID_SEED_FORMAT: "errors:invalidSeedFormat",
  INVALID_AMOUNT_OR_EXCEEDS_BALANCE: "errors:invalidAmountOrExceedsBalance",
  INVALID_DAYS_RANGE: "errors:invalidDaysRange",
  POSITION_NOT_FOUND: "errors:positionNotFound",
  INSUFFICIENT_DEMO_BALANCE: "errors:insufficientDemoBalance",
  OPERATION_UNAVAILABLE: "errors:operationUnavailable",
  MISSING_PROVIDER_CONFIG: "errors:missingProviderConfig",
};

export function translateError(err, service = defaultI18n) {
  const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
  const lng = service.getLanguage();
  const example = lng === "pt-BR" ? "10.000,50" : "10,000.50";
  if (code && CODE_TO_ERROR_KEY[code]) {
    return service.t(CODE_TO_ERROR_KEY[code], { example });
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return service.t("errors:unknown");
}

export {
  DEFAULT_LANGUAGE,
  FALLBACK_LANGUAGE,
  LANGUAGE_META,
  NAMESPACES,
  REGIONAL_LOCALES,
  STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  detectLanguage,
  normalizeLanguage,
  tryNormalizeLanguage,
  safeReadStoredLanguage,
  safePersistLanguage,
  formatNumber,
  formatADA,
  formatTokenAmount,
  formatPercentage,
  formatDate,
  formatDateTime,
  formatDuration,
  formatRelativeTime,
  parseRegionalDecimalToScaledBigInt,
  parseRegionalAdaToLovelace,
};
