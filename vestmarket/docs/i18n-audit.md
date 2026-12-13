# VestMarket — Frontend Internationalization (i18n) Audit

Audit of all user-visible strings, dynamic templates, accessibility attributes, number/date formatting calls, and non-translatable blockchain identifiers across `frontend/`.

Supported target locales:
- **`es`** (Spanish — default and structural fallback, number/date regional locale `es-PE`)
- **`en`** (English, regional locale `en-US`)
- **`pt-BR`** (Brazilian Portuguese, regional locale `pt-BR`)

---

## 1. Non-Translatable Technical & Domain Tokens

These literals and identifiers **must remain untranslated** across every locale:

| Category | Exact Identifiers / Tokens | Rationale |
|---|---|---|
| Brand & Protocol | `VestMarket`, `Cardano`, `Cardano Preprod`, `Preview`, `Mainnet`, `Yaci DevKit`, `MeshJS`, `Aiken`, `Demeter`, `Blockfrost`, `CIP-30`, `CIP-33` | Official brand, network, protocol, and SDK names |
| Assets & Tickers | `ADA`, `lovelace`, `MIN`, `SNEK`, `IAG`, `WMTX`, `INDY`, `VEST_RIGHT`, `SETTINGS` | Official asset tickers and on-chain token names |
| Contract & Validator IDs | `linear_vesting`, `vesting_claim_router`, `vesting_market`, `vesting_right_nft`, `settings`, `unspendable`, `BuyListing`, `CancelListing`, `CancelVesting`, `ClaimVesting`, `SettingsDatum`, `ListingDatum`, `VestingDatum` | On-chain script identifiers and redeemer/datum types |
| Blockchain & Env Artifacts | Bech32 addresses (`addr_test1...`), 56-hex policy IDs, 64-hex tx hashes, `UTxO` references (`txHash#index`), CBOR hex, `bps`, `APR`, `OK`, `.env` keys (`DEMETER_API_KEY`, `INDEXER_URL`, `CARDANO_NETWORK`), storage keys (`vestmarket.language.v1`, `vestmarket.demo.v1`, `vestmarket.theme`, `vestmarket.watchedPolicies.v1`) | Immutable cryptographic/technical identifiers and configuration seams |

---

## 2. Demo Web Application (`frontend/demo.html`, `frontend/src/demo.js`, `frontend/src/market.js`)

| File | View / Area | Original Text | Translation Key | Dynamic Variables | Status |
|---|---|---|---|---|---|
| `frontend/demo.html` | Document | `VestMarket · Mercado de vesting` | `navigation:demoPageTitle` | — | Audited |
| `frontend/demo.html` | Header Nav | `Mercado` | `navigation:market` | — | Audited |
| `frontend/demo.html` | Header Nav | `Mis posiciones` | `navigation:myPositions` | — | Audited |
| `frontend/demo.html` | Header Nav | `Actividad` | `navigation:activity` | — | Audited |
| `frontend/demo.html` | Header Actions | `Modo demo` | `navigation:demoMode` | — | Audited |
| `frontend/demo.html` | Header Actions | `Conectar billetera` (text & `aria-label`) | `navigation:connectWallet` | — | Audited |
| `frontend/demo.html` | Tools Tabs | `Todas las ofertas` | `marketplace:allOffers` | — | Audited |
| `frontend/demo.html` | Tools Tabs | `Favoritas` | `marketplace:favorites` | — | Audited |
| `frontend/demo.html` | Search Input | `Buscar activo` (`placeholder` & `aria-label`) | `marketplace:searchPlaceholder` | — | Audited |
| `frontend/demo.html` | Sort Select | `Ordenar ofertas` (`aria-label`) | `marketplace:sortLabel` | — | Audited |
| `frontend/demo.html` | Sort Options | `Destacadas`, `Mayor descuento`, `Menor precio`, `Menor plazo` | `marketplace:sortDefault`, `sortDiscount`, `sortPrice`, `sortDays` | — | Audited |
| `frontend/demo.html` | Footer | `Simulación local · Precios ficticios · Sin fondos reales` | `common:demoFooterDisclaimer` | — | Audited |
| `frontend/demo.html` | Footer Theme | `Modo oscuro` / `Modo claro` (`demo.js` L7) | `navigation:darkMode`, `navigation:lightMode` | — | Audited |
| `frontend/demo.html` | Modal Close | `Cerrar` (`aria-label`) | `common:close` | — | Audited |
| `frontend/src/demo.js` | Hero Headings | `Mercado de vesting`, `Mis posiciones`, `Actividad` | `marketplace:title`, `portfolio:title`, `activity:title` | — | Audited |
| `frontend/src/demo.js` | Hero Subtitles | `Compra y vende derechos...`, `Retira activos liberados...`, `Consulta tus operaciones...` | `marketplace:subtitle`, `portfolio:subtitle`, `activity:subtitle` | — | Audited |
| `frontend/src/demo.js` | Hero Stats | `Ofertas activas`, `Valor en venta`, `Descuento medio`, `Saldo demo`, `Posiciones`, `En venta` | `marketplace:activeOffers`, `valueListed`, `averageDiscount`, `portfolio:demoBalance`, `portfolio:positionsCount`, `portfolio:forSaleCount` | `value`, `percent` | Audited |
| `frontend/src/demo.js` | Balances Bar | `Tokens retirados` | `portfolio:claimedTokens` | — | Audited |
| `frontend/src/demo.js` | Card Badge | `Al valor simulado`, `{{pct}} % de descuento`, `{{pct}} % de prima` | `marketplace:atSimulatedValue`, `marketplace:discountPercent`, `marketplace:premiumPercent` | `pct` | Audited |
| `frontend/src/demo.js` | Card Labels | `En vesting`, `Precio`, `Disponible`, `{{percent}}% liberado`, `{{count}} días restantes`, `Favorita {{symbol}} {{id}}` | `vesting:inVesting`, `marketplace:price`, `vesting:available`, `vesting:percentReleased`, `marketplace:remainingDays` (`_one`/`_other`), `marketplace:favoriteAria` | `percent`, `count`, `symbol`, `id` | Audited |
| `frontend/src/demo.js` | Card CTA | `Gestionar oferta`, `Gestionar posición`, `Ver oferta` | `marketplace:manageOffer`, `portfolio:managePosition`, `marketplace:viewOffer` | — | Audited |
| `frontend/src/demo.js` | Portfolio Summary | `Compras simuladas`, `Costo {{cost}} ADA · Valor total {{value}} ADA · Retorno teórico {{returnPct}}`, `Compra en el mercado para ver el retorno teórico.`, `Incluye lo retirado...`, `+ Crear posición` | `portfolio:simulatedPurchases`, `portfolio:returnSummary`, `portfolio:emptyReturnHint`, `portfolio:portfolioFootnote`, `portfolio:createPosition` | `cost`, `value`, `returnPct` | Audited |
| `frontend/src/demo.js` | Upcoming Maturity | `#{{id}} · {{symbol}} · Liberación total en {{count}} día(s)`, `Liberación completa`, ` · En venta` | `portfolio:upcomingMaturity` (`_one`/`_other`), `portfolio:fullReleaseDone`, `portfolio:listedSuffix` | `id`, `symbol`, `count` | Audited |
| `frontend/src/demo.js` | Create Modal | `Crear posición`, `Bloquea parte de tus {{balance}} ADA de prueba...`, `Monto en ADA`, `Plazo en días`, `Simular bloqueo` | `portfolio:createModalTitle`, `portfolio:createModalHint`, `vesting:amountAda`, `vesting:termDays`, `vesting:simulateLock` | `balance` | Audited |
| `frontend/src/demo.js` | Empty States | `Aún no hay operaciones.`, `No hay ofertas que coincidan.`, `No tienes posiciones activas.`, `Ver mercado` | `activity:empty`, `marketplace:emptyFiltered`, `portfolio:empty`, `marketplace:viewMarket` | — | Audited |
| `frontend/src/demo.js` | Detail Modal | `Tu posición`, `Detalle de la oferta`, `Disponible hoy`, `Liberación acumulada · {{released}} de {{total}} {{symbol}}`, `Inicio {{start}}`, `Fin {{end}}`, `Valor simulado`, `Comparación`, `Saldo tras la compra`, `Saldo insuficiente · faltan`, `Simulación local sin comisiones ni fondos reales.`, `Retirar disponible`, `Precio en ADA`, `Ingresa un precio para compararlo con el valor simulado.`, `Escribe un número entero de ADA mayor que cero.`, `Simular compra`, `Retirar oferta`, `Publicar oferta` | `portfolio:yourPosition`, `marketplace:offerDetails`, `vesting:availableToday`, `vesting:cumulativeRelease`, `vesting:startLabel`, `vesting:endLabel`, `marketplace:simulatedValue`, `marketplace:comparison`, `portfolio:balanceAfterPurchase`, `wallet:insufficientShortfall`, `common:localSimulationNote`, `vesting:withdrawAvailable`, `marketplace:askPriceAda`, `marketplace:enterPricePrompt`, `errors:invalidWholeAdaPrice`, `marketplace:simulateBuy`, `vesting:cancelOffer`, `vesting:publishOffer` | `released`, `total`, `symbol`, `start`, `end` | Audited |
| `frontend/src/demo.js` | Demo Modal | `Dispones de {{balance}} ADA ficticios...`, `Reiniciar borra...`, `Reiniciar simulación`, `Simulación reiniciada` | `notifications:demoBalanceDescription`, `notifications:demoResetWarning`, `common:resetSimulation`, `notifications:simulationReset` | `balance` | Audited |
| `frontend/src/demo.js` | Storage Notice | `No se pudo guardar la simulación en este navegador.` | `errors:localStorageWriteFailed` | — | Audited |
| `frontend/src/market.js` | Domain Errors | `El monto debe ser positivo y no superar el saldo.`, `Elige entre 1 y 3650 días.`, `Posición inexistente`, `Saldo de prueba insuficiente`, `Operación no disponible` | `errors:invalidAmountOrExceedsBalance`, `errors:invalidDaysRange`, `errors:positionNotFound`, `errors:insufficientDemoBalance`, `errors:operationUnavailable` | — | Audited |
| `frontend/src/market.js` | Structured History | `Bloqueo · ...`, `Compra · ...`, `Retiro · ...`, `Publicación · ...`, `Oferta retirada` | `activity:lockEntry`, `purchaseEntry`, `claimEntry`, `listEntry`, `cancelEntry`, `legacyFallback` | `amount`, `days`, `asset`, `positionId`, `rawDetail` | Audited |

---

## 3. Connected Cardano CIP-30 Application (`frontend/index.html`, `frontend/src/main.ts`, `frontend/src/helpers.ts`, `frontend/lib/config.mjs`)

| File | View / Area | Original Text | Translation Key | Dynamic Variables | Status |
|---|---|---|---|---|---|
| `frontend/index.html` | Document & Topbar | `VestMarket — Secondary OTC Market for Linear Vesting`, `Secondary OTC Liquidity for Cardano Linear Vesting`, `Demo en español`, `Loading network...`, `Connect Wallet` | `navigation:appPageTitle`, `navigation:appSubtitle`, `navigation:openDemo`, `wallet:loadingNetwork`, `wallet:connectWallet` | — | Audited |
| `frontend/index.html` | Config Bar | `Settings Seed (txHash#index)`, `Auto-loaded or txHash#0`, `Settings Policy ID (override)`, `56-hex policy ID`, `Refresh On-Chain State` | `settings:seedLabel`, `seedPlaceholder`, `policyOverrideLabel`, `policyPlaceholder`, `common:refreshOnChain` | — | Audited |
| `frontend/index.html` | Navigation Tabs | `My Positions` (`Mis posiciones`), `Marketplace` (`Mercado`), `Claim` (`Cobrar`), `Settings` (`Protocol`) | `navigation:myPositions`, `marketplace`, `claim`, `settings`, `protocol` | — | Audited |
| `frontend/index.html` | Lock Form | `Lock Linear Vesting Position`, description, `Initial NFT Holder Address`, `Defaults to connected wallet`, `Asset Type`, `ADA (lovelace)`, `Native Token (policy.assetHex)`, `Total Amount...`, `Policy ID (56 hex)`, `Asset Name (hex)`, `Start Offset (minutes from now)`, `Vesting Duration (minutes)`, `Recovery Delay After End (minutes)`, `Mint Right NFT & Lock Position` | `vesting:lockCardTitle`, `lockCardDesc`, `initialHolderLabel`, `defaultsToConnected`, `assetTypeLabel`, `assetAda`, `assetToken`, `totalAmountLabel`, `policyIdLabel`, `assetNameHexLabel`, `startOffsetMinLabel`, `durationMinLabel`, `recoveryDelayMinLabel`, `mintAndLockBtn` | — | Audited |
| `frontend/index.html` | Watch & Positions | `Track External Right Policy ID`, description, `rightPolicyId (56 hex)`, `Watch Policy`, `All Active Linear Vesting UTxOs` | `portfolio:trackExternalTitle`, `trackExternalDesc`, `rightPolicyPlaceholder`, `watchPolicyBtn`, `allActiveVestingsTitle` | — | Audited |
| `frontend/index.html` | Marketplace Forms | `List Vesting Right NFT for Sale`, description, `Right Policy ID (56 hex)`, `Paired Vesting UTxO (txHash#outputIndex)`, `Price Numerator (lovelace)`, `Price Denominator`, `Create Listing`, `OTC Yield & Discount Evaluator`, description, `Assumed Spot Price for Native Tokens (lovelace per base unit)`, `Secondary OTC Order Book` | `marketplace:listFormTitle`, `listFormDesc`, `rightPolicyInputLabel`, `pairedVestingLabel`, `priceNumLabel`, `priceDenLabel`, `createListingBtn`, `evaluatorTitle`, `evaluatorDesc`, `spotPriceLabel`, `orderBookTitle` | — | Audited |
| `frontend/index.html` | Claim Tab | `Claim Unlocked Vesting Allocation (Withdraw-0 Router)`, description | `vesting:claimCardTitle`, `claimCardDesc` | — | Audited |
| `frontend/index.html` | Settings Tab | `Active Protocol Settings`, `Governance & Deployment Controls`, `Propose Timelocked Update (Admin Only)`, `New Fee (bps, max 1000)`, `New Update Delay (ms)`, `New Treasury Address`, `Propose Settings Update`, `Execute Pending Update`, `Cancel Pending Update`, `Deploy New Settings Singleton`, `Fee (bps, max 1000)`, `Update Delay (ms)`, `Treasury Address`, `Deploy Settings` | `settings:activeTitle`, `governanceTitle`, `proposeTitle`, `newFeeLabel`, `newDelayLabel`, `newTreasuryLabel`, `proposeBtn`, `executeBtn`, `cancelBtn`, `deployTitle`, `feeLabel`, `delayLabel`, `treasuryLabel`, `deployBtn` | — | Audited |
| `frontend/index.html` | Activity Log | `Activity Log`, `Clear`, `Ready.` | `activity:logTitle`, `common:clear`, `activity:ready` | — | Audited |
| `frontend/src/main.ts` | Status & Wallet | `... Proxy`, `... Read-only / Unconfigured`, `No compiled blueprint found...`, `No matching live deployment manifest...`, `No CIP-30 wallet detected`, `Switch your wallet to {{network}} and reconnect.`, `Connected CIP-30 wallet ({{walletId}}): {{address}}`, `Wallet connection failed: {{reason}}` | `wallet:proxyStatus`, `readOnlyUnconfigured`, `errors:noBlueprint`, `notifications:manifestMismatch`, `wallet:noCip30Detected`, `wallet:wrongNetwork`, `wallet:connectedDetail`, `errors:walletConnectionFailed` | `network`, `providerKind`, `walletId`, `address`, `reason` | Audited |
| `frontend/src/main.ts` | On-Chain Cards | `No VEST_RIGHT NFTs found...`, `Connect a CIP-30 wallet...`, `Right Policy`, `NFT UTxO`, `Paired Vesting`, `Not found on-chain`, `Prefill Listing Form`, `No active linear_vesting UTxOs indexed yet.`, `Vesting UTxO`, `Remaining / Total`, `Unlocked Progress`, `ends in ...`, `Recovery After`, `Role Match`, `NFT Holder`, `Locker`, `Observer`, `Reclaim Unclaimed (CancelVesting)`, `Recovery Locked (...)` | `portfolio:noOwnedNfts`, `connectForNfts`, `rightPolicy`, `nftUtxo`, `pairedVesting`, `common:notFoundOnChain`, `marketplace:prefillListing`, `vesting:noActiveUtxos`, `vestingUtxoLabel`, `remainingTotal`, `unlockedProgress`, `recoveryAfter`, `roleMatch`, `roleNftHolder`, `roleLocker`, `roleObserver`, `reclaimUnclaimedBtn`, `recoveryLockedBtn` | `pct`, `duration`, `dateTime` | Audited |
| `frontend/src/main.ts` | Market & Claim Cards | `Price numerator and denominator must be > 0.`, `Effective Ask: ...`, `Enter valid integer...`, `No open listings...`, `No active listings to benchmark.`, `Showing {{count}} active OTC listing(s) · Protocol fee: {{feeBps}} bps ({{feePct}}%)`, `Seller`, `Locked Balance`, `Pairing pending / claimed`, `Ask Price (ADA)`, `Discount vs Spot`, `Implied Return to End`, `Annualized APR`, `Vested / N/A`, `Fee / Seller Net`, `Ends In`, `Buy Right NFT`, `Cancel Listing`, `Claim Router Hash`, `Claimable Now`, `Unvested Remaining`, `Claim {{amount}}`, `Nothing Claimable Yet`, `No active Settings UTxO found...` | `errors:priceFractionPositive`, `marketplace:effectiveAskPreview`, `errors:invalidIntegerFraction`, `marketplace:emptyOrderBook`, `emptyBenchmark`, `benchmarkSummary`, `seller`, `lockedBalance`, `pairingPending`, `askPriceAda`, `discountVsSpot`, `impliedReturnToEnd`, `annualizedApr`, `vestedNa`, `feeSellerNet`, `endsIn`, `buyRightNft`, `cancelListingBtn`, `vesting:claimRouterHash`, `claimableNow`, `unvestedRemaining`, `claimAmountBtn`, `nothingClaimable`, `settings:noActiveSettings` | `count`, `feeBps`, `feePct`, `ask`, `fee`, `net`, `amount` | Audited |
| `frontend/src/main.ts` | TX Log & Validation | `Building & signing {{action}}...`, `{{action}} submitted: {{txHash}}`, `{{action}} failed: {{reason}}`, `Invalid policy ID: expected 56 hex characters.`, `Tracking VestingRightNFT policy {{policy}}.`, `Connect a CIP-30 wallet and configure a chain provider first.`, `Enter Settings Seed or Settings Policy ID before listing.`, `Connected wallet does not hold VEST_RIGHT NFT...`, `Missing connected wallet or active Settings UTxO.`, `Settings Seed (txHash#index) is required...` | `notifications:txSigning`, `txSubmitted`, `txFailed`, `errors:invalidPolicyId`, `notifications:trackingPolicy`, `errors:connectWalletAndProvider`, `errors:enterSettingsFirst`, `errors:missingRightNft`, `errors:missingWalletOrSettings`, `errors:settingsSeedRequired` | `action`, `txHash`, `reason`, `policy` | Audited |
| `frontend/lib/config.mjs` | Server Config | Missing Demeter/Yaci fallback message | `errors:missingProviderConfig` | — | Audited |
| `frontend/src/helpers.ts` | Input & Time | `Enter a positive ADA amount...`, `Seed must be formatted...`, `now`, `Xd Yh`, `Xh Ym` | `errors:invalidAdaAmount`, `errors:invalidSeedFormat`, `common:relativeNow`, duration units | `value` | Audited |

---

## 4. Static / Backend / Documentation Files Excluded from UI Translation Scope

- `server.mjs`: Operational console logs (`VestMarket frontend running at ...`) and internal JSON error keys remain in English/standardized codes cleanly while UI translates user-facing alerts.
- `scripts/build.mjs`: Build-time CLI logs only.
- `on-chain/**`, `off-chain/**`, `blueprint/**`, `spec/**`, `.env`: Untouched per technical constraints.
