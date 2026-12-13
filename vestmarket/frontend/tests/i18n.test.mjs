import assert from "node:assert/strict";
import test from "node:test";

import { validateI18nDictionaries } from "../scripts/validate-i18n.mjs";
import { createI18nService, translateError } from "../src/i18n/index.js";
import {
  detectLanguage,
  normalizeLanguage,
  safePersistLanguage,
  safeReadStoredLanguage,
} from "../src/i18n/detection.js";
import {
  formatHistoryEntryText,
  initial,
  migrateState,
  createPosition,
  transact,
} from "../src/market.js";

function makeMemoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => Object.fromEntries(map),
  };
}

test("language normalization handles regional variants and unsupported codes", () => {
  assert.equal(normalizeLanguage("es-PE"), "es");
  assert.equal(normalizeLanguage("es-ES"), "es");
  assert.equal(normalizeLanguage("es-MX"), "es");
  assert.equal(normalizeLanguage("es-AR"), "es");
  assert.equal(normalizeLanguage("en-US"), "en");
  assert.equal(normalizeLanguage("en-GB"), "en");
  assert.equal(normalizeLanguage("en-AU"), "en");
  assert.equal(normalizeLanguage("pt"), "pt-BR");
  assert.equal(normalizeLanguage("pt-BR"), "pt-BR");
  assert.equal(normalizeLanguage("pt_PT"), "pt-BR");
  assert.equal(normalizeLanguage("fr-FR"), "es");
  assert.equal(normalizeLanguage("de-DE"), "es");
  assert.equal(normalizeLanguage(""), "es");
  assert.equal(normalizeLanguage(null), "es");
});

test("language detection obeys stored preference -> navigator.languages -> es fallback priority", () => {
  const storageEn = makeMemoryStorage({ "vestmarket.language.v1": "en-GB" });
  assert.equal(
    detectLanguage({ storage: storageEn, navigatorObj: { languages: ["pt-BR"] } }),
    "en",
  );

  const emptyStorage = makeMemoryStorage();
  assert.equal(
    detectLanguage({
      storage: emptyStorage,
      navigatorObj: { languages: ["fr-FR", "pt-PT", "en-US"] },
    }),
    "pt-BR",
  );

  assert.equal(
    detectLanguage({
      storage: emptyStorage,
      navigatorObj: { languages: ["de-DE", "ja-JP"] },
    }),
    "es",
  );

  // Invalid saved value falls back to navigator.languages
  const invalidStored = makeMemoryStorage({ "vestmarket.language.v1": "klingon" });
  assert.equal(
    detectLanguage({ storage: invalidStored, navigatorObj: { languages: ["en-AU"] } }),
    "en",
  );
});

test("handles disabled or throwing localStorage (private browsing) without crashing", () => {
  const brokenStorage = {
    getItem() {
      throw new Error("SecurityError: storage disabled");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(safeReadStoredLanguage(brokenStorage), null);
  assert.equal(safePersistLanguage("pt-BR", brokenStorage), false);
  assert.equal(
    detectLanguage({ storage: brokenStorage, navigatorObj: { languages: ["en-US"] } }),
    "en",
  );

  const svc = createI18nService({ storage: brokenStorage, navigatorObj: { languages: ["en"] } });
  assert.equal(svc.init(), "en");
  assert.equal(svc.setLanguage("pt-BR"), "pt-BR");
  assert.equal(svc.t("marketplace:title"), "Mercado de vesting");
});

test("switches es -> en -> pt-BR -> es, updates document metadata, and keeps translations consistent", () => {
  const storage = makeMemoryStorage();
  const fakeDoc = {
    documentElement: { lang: "es" },
    title: "",
    querySelectorAll: () => [],
  };
  const events = [];
  const svc = createI18nService({
    storage,
    navigatorObj: { languages: ["es-PE"] },
    documentObj: fakeDoc,
    titleKey: "navigation:demoPageTitle",
  });
  svc.onLanguageChange((lng) => events.push(lng));

  assert.equal(svc.init(), "es");
  assert.equal(fakeDoc.documentElement.lang, "es");
  assert.equal(fakeDoc.title, "VestMarket · Mercado de vesting");
  assert.equal(svc.t("marketplace:remainingDays", { count: 1 }), "1 día restante");
  assert.equal(svc.t("marketplace:remainingDays", { count: 5 }), "5 días restantes");

  svc.setLanguage("en");
  assert.equal(storage.dump()["vestmarket.language.v1"], "en");
  assert.equal(fakeDoc.documentElement.lang, "en");
  assert.equal(fakeDoc.title, "VestMarket · Vesting Marketplace");
  assert.equal(svc.t("marketplace:remainingDays", { count: 1 }), "1 day remaining");
  assert.equal(svc.t("marketplace:remainingDays", { count: 5 }), "5 days remaining");

  svc.setLanguage("pt-BR");
  assert.equal(storage.dump()["vestmarket.language.v1"], "pt-BR");
  assert.equal(fakeDoc.documentElement.lang, "pt-BR");
  assert.equal(svc.t("marketplace:activeOffers"), "Ofertas ativas");
  assert.equal(svc.t("marketplace:remainingDays", { count: 1 }), "1 dia restante");
  assert.equal(svc.t("marketplace:remainingDays", { count: 5 }), "5 dias restantes");

  svc.setLanguage("es");
  assert.deepEqual(events, ["en", "pt-BR", "es"]);
});

test("missing translation key falls back safely without throwing", () => {
  const svc = createI18nService({ storage: null, navigatorObj: null });
  svc.init({ lng: "en" });
  assert.equal(svc.t("marketplace:nonExistentKeyForTest"), "nonExistentKeyForTest");
});

test("structured market history & migration translate across languages without losing legacy records", () => {
  const legacySaved = {
    start: 1_700_000_000_000,
    balance: 7875,
    stars: [0],
    rows: initial(1_700_000_000_000).rows,
    history: [
      { id: 0, detail: "Compra · 2125 ADA", now: 1_797_033_600_000 },
      { id: 1, detail: "Retiro · 4500 MIN", now: 1_797_033_700_000 },
      { id: 9, detail: "Bloqueo · 500 ADA · 30 días", now: 1_797_033_800_000 },
      { id: 2, detail: "Oferta retirada", now: 1_797_033_850_000 },
      { id: 3, detail: "Nota antigua personalizada", now: 1_797_033_900_000 },
    ],
  };

  const migrated = migrateState(legacySaved);
  assert.equal(migrated.history.length, 5);
  assert.equal(migrated.stars[0], 0);
  assert.equal(migrated.balance, 7875);
  assert.equal(migrated.history[0].type, "purchase");
  assert.equal(migrated.history[4].type, "legacy");

  const svc = createI18nService({ storage: null, navigatorObj: null });
  svc.init({ lng: "es" });
  assert.equal(formatHistoryEntryText(migrated.history[0], svc), "Compra de 2,125 ADA");
  assert.equal(formatHistoryEntryText(migrated.history[4], svc), "Operación previa: Nota antigua personalizada");

  svc.setLanguage("en");
  assert.equal(formatHistoryEntryText(migrated.history[0], svc), "Purchase of 2,125 ADA");
  assert.equal(formatHistoryEntryText(migrated.history[1], svc), "Withdrawal of 4,500 MIN");
  assert.equal(formatHistoryEntryText(migrated.history[2], svc), "Locked 500 ADA for 30 days");

  svc.setLanguage("pt-BR");
  assert.equal(formatHistoryEntryText(migrated.history[0], svc), "Compra de 2.125 ADA");
  assert.equal(formatHistoryEntryText(migrated.history[2], svc), "Bloqueio de 500 ADA por 30 dias");

  // New market operations emit structured entries directly
  const fresh = initial(0);
  createPosition(fresh, 500, 1, 100);
  transact(fresh, 0, "buy", null, 200);
  assert.equal(fresh.history[0].type, "purchase");
  assert.equal(fresh.history[1].type, "lock");
  assert.equal(formatHistoryEntryText(fresh.history[1], svc), "Bloqueio de 500 ADA por 1 dia");
});

test("error translation maps domain codes across locales and keeps script tags unexecuted", () => {
  const svc = createI18nService({ storage: null, navigatorObj: null });
  svc.init({ lng: "en" });

  const s = initial();
  try {
    createPosition(s, 999_999, 10);
  } catch (err) {
    assert.equal(translateError(err, svc), "Amount must be positive and cannot exceed available balance.");
  }

  svc.setLanguage("pt-BR");
  try {
    transact(s, 999, "buy");
  } catch (err) {
    assert.equal(translateError(err, svc), "Posição inexistente.");
  }

  const xssAttempt = "<img src=x onerror=alert(1)>";
  const rendered = svc.t("notifications:trackingPolicy", { policy: xssAttempt });
  assert.ok(rendered.includes(xssAttempt));
});

test("dictionary validation script reports 100% coverage and zero issues across all locales", () => {
  const report = validateI18nDictionaries();
  assert.equal(report.passed, true, report.issues.join("\n"));
  assert.equal(report.coverage.es.pct, 100);
  assert.equal(report.coverage.en.pct, 100);
  assert.equal(report.coverage["pt-BR"].pct, 100);
  assert.equal(report.counts.missingKeys, 0);
  assert.equal(report.counts.invalidVariables, 0);
  assert.equal(report.counts.invalidJson, 0);
});
