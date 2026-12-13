# VestMarket Translation & Localization Guide

## 1. Namespace Conventions

All translation dictionaries live under `frontend/src/i18n/locales/<lang>/<namespace>.json`:

- `common.json` — Generic actions (`close`, `clear`, `cancel`), disclaimers, selector labels
- `navigation.json` — Document titles, navbar tabs, theme toggle labels
- `marketplace.json` — Listings, sorting, search, discounts/premiums, OTC yield metrics
- `portfolio.json` — Balances, simulated portfolio summary, upcoming maturities, NFT tracking
- `vesting.json` — Locking schedules, linear release curve, claiming, recovery/cancel controls
- `wallet.json` — CIP-30 connection states, network indicators, wallet errors
- `settings.json` — Protocol `fee_bps`, treasury, admin governance, timelock status
- `activity.json` — Structured transaction history templates (`_one`/`_other`) & activity log
- `notifications.json` — Non-blocking confirmations, demo instructions, tx submission logs
- `errors.json` — Domain validation errors mapped by `CODE_TO_ERROR_KEY`

Rules:
1. Always add new keys to **`es` first** (the structural reference), then mirror identically in `en` and `pt-BR`.
2. Keep interpolation variable names (`{{amount}}`, `{{count}}`, `{{symbol}}`, `{{feeBps}}`) identical across all languages.
3. For pluralizable messages using `{{count}}`, define both `<key>_one` and `<key>_other`.
4. Never translate tickers (`ADA`, `MIN`, `SNEK`, `INDY`, `IAG`, `WMTX`), contract names (`linear_vesting`, `vesting_market`, `vesting_claim_router`), addresses, policy IDs, or hashes.

## 2. How to Localize a New UI Feature

1. Add descriptive keys to the relevant `es/*.json`, `en/*.json`, and `pt-BR/*.json` files.
2. In static HTML (`demo.html` or `index.html`), annotate text nodes with `data-i18n="ns:key"`, placeholders with `data-i18n-placeholder="ns:key"`, and accessibility attributes with `data-i18n-aria-label="ns:key"`. Keep inline SVG icons outside text `<span>` targets so `textContent` hydration never removes icons.
3. In JS/TS views:
   - Use `t("ns:key", vars)` and insert dynamic strings with `textContent` or HTML-escaped helpers (`esc(...)`).
   - Use `formatADA`, `formatTokenAmount`, `formatPercentage`, `formatDate`, `formatDateTime`, and `formatRelativeTime` from `src/i18n/index.js` instead of `.toLocaleString()` or hardcoded currency strings.
   - Throw coded errors (`err.code = "MY_ERROR_CODE"`) and map them in `CODE_TO_ERROR_KEY` inside `src/i18n/index.js` instead of embedding UI language inside domain logic.
4. Run `npm --prefix frontend run i18n:check` and `just -f frontend/Justfile test`.

---

## 3. Worked Example: Adding French (`fr`) Without Touching Business Logic

To add French (`fr`, regional locale `fr-FR`) later, **zero lines** of vesting, transaction, wallet, or demo state-machine logic need to change:

1. **Create dictionary directory**: Copy `frontend/src/i18n/locales/es/` to `frontend/src/i18n/locales/fr/` and translate all 10 JSON files cleanly keeping `{{variables}}` intact.
2. **Register metadata in `frontend/src/i18n/config.js`**:
   ```js
   fr: {
     code: "fr",
     shortLabel: "FR",
     label: "Français",
     nativeName: "Français",
     regionalLocale: "fr-FR",
     decimalSeparator: ",",
     groupSeparator: "\u202f",
   },
   ```
   And add `fr: "fr-FR"` to `REGIONAL_LOCALES`.
3. **Register browser tag mapping in `frontend/src/i18n/detection.js`**:
   Add `["fr", "fr"]` to `LANGUAGE_MAP` (`fr-FR`, `fr-CA`, `fr` -> `"fr"`).
4. **Register JSON imports in `frontend/src/i18n/index.js`**:
   Import the 10 `locales/fr/*.json` files with `with { type: "json" }` and add `fr: { ... }` to `RESOURCES`.
5. **Update pre-paint `<head>` detector in `demo.html` & `index.html`**:
   Add `if (b === "fr") { d.lang = "fr"; break; }` to the inline FOUC prevention snippet.
6. **Verify automatically**:
   Run `npm --prefix frontend run i18n:check` — the validator automatically picks up `"fr"` from `SUPPORTED_LANGUAGES`, checks 100% key/plural/variable parity against `"es"`, and outputs updated coverage percentages.
