import {
  initial,
  describe,
  transact,
  offers,
  tokenBalances,
  relativePrice,
  createPosition,
  portfolio,
  migrateState,
  matchesFilters,
  releaseSummary,
  estimateReturn,
  formatHistoryEntryText,
} from "./market.js";
import {
  defaultI18n,
  initI18n,
  onLanguageChange,
  applyDomTranslations,
  t,
  formatADA,
  formatDate,
  formatDateTime,
  formatNumber,
  formatPercentage,
  translateError,
} from "./i18n/index.js";
import { mountLanguageSelector } from "./i18n/language-selector.js";

const $ = (s) => document.querySelector(s);

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

initI18n({ titleKey: "navigation:demoPageTitle" });

function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  $("#theme").setAttribute("aria-pressed", String(dark));
  const label = dark ? t("navigation:lightMode") : t("navigation:darkMode");
  $("#theme").textContent = (dark ? "☀ " : "☾ ") + label;
}

const themeKey = "vestmarket.theme";
let preferred;
try {
  preferred = localStorage.getItem(themeKey);
} catch {
  preferred = null;
}
setTheme(preferred ? preferred === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
$("#theme").onclick = () => {
  const dark = !document.documentElement.classList.contains("dark");
  setTheme(dark);
  try {
    localStorage.setItem(themeKey, dark ? "dark" : "light");
  } catch {}
};

const key = "vestmarket.demo.v1";
const fmt = (n, decimals = 2) => formatNumber(n, { maximumFractionDigits: decimals });
const percent = (n) => formatPercentage(n, { maximumFractionDigits: 2 });
const dialog = $("dialog");
const search = $("input[type='search']");
const sort = $("select");

let page = "market";
let favorites = false;
const filters = new Set();
let compact = false;
function clearFilters() {
  filters.clear();
  search.value = "";
  sort.value = "default";
}
let state = null;
let lastNotice = null;
let lastErrorMessageKey = null;
let activeModal = null;

try {
  const raw = JSON.parse(localStorage.getItem(key));
  state = migrateState(raw);
} catch {
  state = null;
}
const firstVisit = state == null;
state ??= initial();

function variation(n) {
  if (n === 0) return t("marketplace:atSimulatedValue");
  const absFormatted = percent(Math.abs(n));
  return n < 0
    ? t("marketplace:premiumPercent", { pct: absFormatted })
    : t("marketplace:discountPercent", { pct: absFormatted });
}

const paths = {
  star: "M12 2l3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1Z",
  wallet: "M20 9V6H5a2 2 0 0 1 0-4h12v4M3 4v15q0 2 2 2h15v-6M22 10h-6a2.5 2.5 0 0 0 0 5h6Z",
  clock: "M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
}

$("header a").insertAdjacentHTML("afterbegin", icon("wallet"));
$("label").insertAdjacentHTML("afterbegin", icon("search"));
$("#stars").insertAdjacentHTML("afterbegin", icon("star"));

const series = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");
$("#hero svg").innerHTML = series(
  74,
  (i) => `
  <path d="M320 ${240 + i} C540 ${240 - i * 4} 630 ${-110 + i * 6} 805 ${121 + i * 1.7} S1030 ${-60 + i * 3} 1170 ${-50 + i * 2}" />
  <path d="M450 ${270 + i} C670 ${-60 + i * 4} 755 ${330 - i * 2} 896 ${112 - i * 1.9} S1030 ${-10 + i * 2} 1150 ${180 - i * 2}" />`,
);

function token({ id, symbol, name }) {
  const dots = series(3, (j) =>
    series(6, (i) => `<circle transform="rotate(${60 * i + 30 * j} 20 20)" cx="20" cy="${14 - j * 5}" r="${2.3 - j * 0.55}"/>`),
  );
  const index = offers.findIndex(([ticker]) => ticker === symbol);
  const mark = [
    dots,
    '<path d="M6 9l8 4q6-2 12 0l8-4-2 14q-12 15-24 0Z"/><path fill="#284fcc" d="M11 19l7 2-2 3zm18 0-7 2 2 3z"/>',
    '<path fill="#96fc64" stroke="#123e34" stroke-width="1.6" d="M8 33q-2-8 10-14Q7 6 23 6q12 0 10 10l-9 2q7 7-4 11l-1 4Z"/><circle fill="#153331" cx="23" cy="11" r="2"/>',
  ][index] || `<text x="20" y="28" text-anchor="middle" font-size="23" font-weight="800">${esc(symbol[0])}</text>`;
  const bg = ["#1849e1", "#4974ef", "#24b787", "#00adb2", "#162844", "#6046de"][index];
  return `<div class="token"><svg viewBox="0 0 40 40" style="background:${bg}">${mark}</svg><div><b>${esc(symbol)}</b><small>${esc(name)} · #${101 + id}</small></div></div>`;
}

function card(r) {
  const saved = state.stars.includes(r.id);
  const favAria = esc(t("marketplace:favoriteAria", { symbol: r.symbol, id: 101 + r.id }));
  const pctReleased = percent(r.progress);
  const remainingText = esc(t("marketplace:remainingDays", { count: r.days }));
  const ctaLabel = r.owned
    ? r.price
      ? t("marketplace:manageOffer")
      : t("portfolio:managePosition")
    : t("marketplace:viewOffer");

  return `<article>
    <div>${token(r)}${r.price ? `<em class="${r.discount <= 0 ? "premium" : ""}">${esc(variation(r.discount))}</em>` : ""}
    <button class="favorite" type="button" data-star="${r.id}" aria-label="${favAria}" aria-pressed="${saved}">${icon("star")}</button></div>
    <div class="amounts"><div><small>${esc(t("vesting:inVesting"))}</small><b>${esc(fmt(r.remaining))} ${esc(r.symbol)}</b></div>
    <div><small>${esc(r.price ? t("marketplace:price") : t("vesting:available"))}</small><b>${esc(r.price ? formatADA(r.price, { fromUnit: "ada" }) : `${fmt(r.available)} ${r.symbol}`)}</b></div></div>
    <div class="progress"><span>${esc(t("vesting:percentReleased", { pct: pctReleased }))}</span><span>${icon("clock")} ${remainingText}</span></div>
    <progress max="100" value="${r.progress}" aria-label="${esc(t("vesting:percentReleased",{pct:pctReleased}))}"></progress>
    ${r.price ? `<div class="today"><small>${esc(t("vesting:availableToday"))}</small><strong>${esc(fmt(r.available))} ${esc(r.symbol)}</strong></div>` : ""}
    <button class="detail" type="button" data-id="${r.id}">${esc(ctaLabel)} ${icon("arrow")}</button>
  </article>`;
}

const ada = n => formatADA(n,{fromUnit:"ada"});
function dashboard() {
  const {schedule,totals,total}=releaseSummary(state);
  if (!schedule.length) return "";
  const segments=[
    ["liquid",t("portfolio:liquid")],
    ["pending",t("portfolio:pendingRelease")],
    ["listed",t("portfolio:forSaleCount")],
  ];
  return `<div class="dashboard">
    <section><small>${esc(t("portfolio:estimatedRemaining"))}</small><b>${esc(ada(total))}</b>
    <div class="allocation" aria-hidden="true">${segments.map(([key])=>
      `<i class="${key}" style="width:${100*totals[key]/total}%"></i>`).join("")}</div>
    ${segments.map(([key,label])=>`<div class="legend"><span><i class="${key}"></i>${esc(label)}</span><strong>${esc(ada(totals[key]))}</strong></div>`).join("")}
    </section>
    <section><b>${esc(t("portfolio:calendar"))}</b>
    <div class="dates">${schedule.map(r=>`<button type="button" data-id="${r.id}">
      <span>${esc(formatDate(r.end))}</span>
      <span>#${101+r.id} · ${esc(r.symbol)} ${icon("arrow")}</span>
    </button>`).join("")}</div></section></div>`;
}

function renderPortfolio() {
  const panel = $("#portfolio");
  panel.hidden = page !== "mine";
  if (panel.hidden) return;
  const { cost, value, returnPct, upcoming } = portfolio(state);
  const summaryText = cost
    ? t("portfolio:returnSummary", {
        cost: formatADA(cost, { fromUnit: "ada" }),
        value: formatADA(value, { fromUnit: "ada" }),
        returnPct: percent(returnPct),
      })
    : t("portfolio:emptyReturnHint");

  panel.innerHTML = `<div><b>${esc(t("portfolio:simulatedPurchases"))}</b>
    <p>${esc(summaryText)}</p>
    <small>${esc(t("portfolio:portfolioFootnote"))}</small>
    ${upcoming
      .map((r) => {
        const msg = r.days
          ? t("portfolio:upcomingMaturity", { id: 101 + r.id, symbol: r.symbol, count: r.days })
          : t("portfolio:fullReleaseDone", { id: 101 + r.id, symbol: r.symbol });
        const suffix = r.price ? t("portfolio:listedSuffix") : "";
        return `<p role="status">${esc(msg + suffix)}</p>`;
      })
      .join("")}
    </div><button class="primary" type="button" id="create">${esc(t("portfolio:createPosition"))}</button>`;

  panel.insertAdjacentHTML("beforeend",dashboard());
  $("#create").onclick = () => openCreateModal();
}

function renderNotice() {
  if (!lastNotice) {
    $("#notice").textContent = "";
    return;
  }
  if (lastNotice.kind === "history" && lastNotice.entry) {
    $("#notice").textContent = formatHistoryEntryText(lastNotice.entry, defaultI18n);
  } else if (lastNotice.kind === "key") {
    $("#notice").textContent = t(lastNotice.key, lastNotice.vars ?? {});
  }
}

function render() {
  applyDomTranslations(document);
  setTheme(document.documentElement.classList.contains("dark"));
  renderNotice();
  if (lastErrorMessageKey) {
    $("#footerDisclaimer").textContent = t(lastErrorMessageKey);
  }

  renderPortfolio();
  const rows = state.rows.map((r) => describe(state, r)).filter((r) => r.remaining);
  const listed = rows.filter((r) => r.price);
  const discounted = listed.filter((r) => r.discount > 0);
  const mine = rows.filter((r) => r.owned);
  const market = page === "market";

  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  $("h1").textContent = {
    market: t("marketplace:title"),
    mine: t("portfolio:title"),
    history: t("activity:title"),
  }[page];
  $("#hero p").textContent = {
    market: t("marketplace:subtitle"),
    mine: t("portfolio:subtitle"),
    history: t("activity:subtitle"),
  }[page];

  const stats = market
    ? [
        [t("marketplace:activeOffers"), formatNumber(listed.length)],
        [t("marketplace:valueListed"), formatADA(listed.reduce((a, r) => a + r.price, 0), { fromUnit: "ada" })],
        [
          t("marketplace:averageDiscount"),
          discounted.length ? percent(discounted.reduce((a, r) => a + r.discount, 0) / discounted.length) : t("common:unavailableShort"),
        ],
      ]
    : [
        [t("portfolio:demoBalance"), formatADA(state.balance, { fromUnit: "ada" })],
        [t("portfolio:positionsCount"), formatNumber(mine.length)],
        [t("portfolio:forSaleCount"), formatNumber(mine.filter((r) => r.price).length)],
      ];

  $("#stats").innerHTML = stats
    .map(([label, value]) => `<div><small>${esc(label)}</small><b>${esc(String(value))}</b></div>`)
    .join("");
  $("#tools").hidden = !market;
  $("#filters").hidden = !market;
  $("#results").classList.toggle("compact", market && compact);
  $("#compact").setAttribute("aria-pressed",String(compact));
  for (const b of document.querySelectorAll("[data-filter]")) {
    b.setAttribute("aria-pressed",String(filters.has(b.dataset.filter)));
  }
  $("#clearFilters").hidden = !(filters.size || search.value || sort.value !== "default");

  const tokens = Object.entries(tokenBalances(state));
  $("#balances").hidden = page !== "mine" || !tokens.length;
  $("#balances").innerHTML =
    `<strong>${esc(t("portfolio:claimedTokens"))}</strong>` +
    tokens.map(([symbol, qty]) => `<span>${esc(fmt(qty))} ${esc(symbol)}</span>`).join("");

  $("#all").classList.toggle("selected", !favorites);
  $("#stars").classList.toggle("selected", favorites);

  let visible = mine;
  if (market) {
    visible = listed.filter(
      (r) =>
        matchesFilters(r,state.balance,filters) && (!favorites || state.stars.includes(r.id)) &&
        `${r.symbol} ${r.name} #${101 + r.id}`.toLowerCase().includes(search.value.trim().toLowerCase()),
    );
    if (sort.value !== "default") {
      visible.sort((a, b) => (sort.value === "discount" ? b.discount - a.discount : a[sort.value] - b[sort.value]));
    }
  }

  $("#matchCount").textContent = t("marketplace:matchCount",{shown:visible.length,total:listed.length});
  const history = page === "history";
  $("#results").classList.toggle("history", history);
  const content = history
    ? state.history
        .map((h) => {
          const row = state.rows[h.id] ?? { id: h.id, owned: false, price: 0, claimed: 0, amount: 0, days: 1 };
          return `<article>${token(describe(state, row))}<b></b><time>${esc(formatDateTime(h.timestamp ?? h.now))}</time></article>`;
        })
        .join("")
    : visible.map(card).join("");

  const emptyMessage = history
    ? t("activity:empty")
    : market
      ? t("marketplace:emptyFiltered")
      : t("portfolio:empty");
  $("#results").innerHTML =
    content || `<article class="empty">${esc(emptyMessage)}<button type="button" id="reset">${esc(t("marketplace:viewMarket"))}</button></article>`;

  if (history) {
    document.querySelectorAll("#results article > b").forEach((b, i) => {
      b.textContent = formatHistoryEntryText(state.history[i], defaultI18n);
    });
  }
}

function save(noticeObj = null) {
  lastNotice = noticeObj;
  try {
    localStorage.setItem(key, JSON.stringify(state));
    lastErrorMessageKey = null;
  } catch {
    lastErrorMessageKey = "errors:localStorageWriteFailed";
  }
  render();
}

function openModal(html, submit, modalMeta = null) {
  activeModal = modalMeta;
  $("form section").innerHTML = html + '<p role="alert"></p>';
  $("form").onsubmit = (e) => {
    e.preventDefault();
    try {
      submit(new FormData(e.target));
      activeModal = null;
      dialog.close();
      const latest = state.history[0];
      save(
        latest
          ? { kind: "history", entry: latest }
          : { kind: "key", key: "notifications:simulationReset" },
      );
    } catch (error) {
      $("[role=alert]").textContent = translateError(error);
    }
  };
  if (!dialog.open) dialog.showModal();
}

function openCreateModal(draft = {}) {
  const balFormatted = formatADA(state.balance, { fromUnit: "ada" });
  openModal(
    `<h2>${esc(t("portfolio:createModalTitle"))}</h2>
    <p>${esc(t("portfolio:createModalHint", { balance: balFormatted }))}</p>
    <label>${esc(t("vesting:amountAda"))}<input name="amount" type="number" min="1" max="${state.balance}" value="${esc(draft.amount ?? "")}" required></label>
    <label>${esc(t("vesting:termDays"))}<input name="days" type="number" min="1" max="3650" value="${esc(draft.days ?? "30")}" required></label>
    <button class="primary" ${state.balance ? "" : "disabled"}>${esc(t("vesting:simulateLock"))}</button>`,
    (data) => createPosition(state, Number(data.get("amount")), Number(data.get("days"))),
    { kind: "create" },
  );
}

function openDemoModal() {
  const balFormatted = formatADA(state.balance, { fromUnit: "ada" });
  openModal(
    `<h2>${esc(t("notifications:demoTitle"))}</h2>
    <p>${esc(t("notifications:demoBalanceDescription", { balance: balFormatted }))}</p>
    <p>${esc(t("notifications:demoResetWarning"))}</p>
    <button class="primary">${esc(t("common:resetSimulation"))}</button>`,
    () => {
      state = initial();
      clearFilters();
      page = "market";
      favorites = false;
      search.value = "";
    },
    { kind: "demo" },
  );
}

function details(id, draftPrice = "", change = 0) {
  const r = describe(state, state.rows[id]);
  const action = !r.owned ? "buy" : r.price ? "cancel" : "sell";
  const field = (k, v) => `<p class="line">${esc(k)}<b>${esc(v)}</b></p>`;
  const pctReleased = percent(r.progress);
  const cumText = t("vesting:cumulativeRelease", {
    released: fmt(r.released),
    total: fmt(r.total),
    symbol: r.symbol,
  });
  const ctaByAction = {
    buy: t("marketplace:simulateBuy"),
    cancel: t("vesting:cancelOffer"),
    sell: t("vesting:publishOffer"),
  };

  openModal(
    `${token(r)}<h2>${esc(r.owned ? t("portfolio:yourPosition") : t("marketplace:offerDetails"))}</h2>
    ${field(t("vesting:inVesting"), `${fmt(r.remaining)} ${r.symbol}`)}
    ${field(t("vesting:availableToday"), `${fmt(r.available)} ${r.symbol}`)}
    <figure><figcaption>${esc(cumText)}</figcaption>
    <svg viewBox="0 0 300 70" role="img" aria-label="${esc(t("vesting:progressAria", { pct: pctReleased }))}">
      <path d="M4 65L296 5" stroke="currentColor" stroke-dasharray="4 4"/>
      <path d="M4 65l${2.92 * r.progress} -${0.6 * r.progress}" stroke="var(--purple)" stroke-width="3"/>
      <circle cx="${4 + 2.92 * r.progress}" cy="${65 - 0.6 * r.progress}" r="4" fill="var(--purple)"/>
    </svg>
    <small class="line">${esc(t("vesting:startLabel", { date: formatDate(r.from) }))}<span>${esc(t("vesting:endLabel", { date: formatDate(r.end) }))}</span></small></figure>
    ${field(t("marketplace:simulatedValue"), formatADA(r.spot, { fromUnit: "ada" }))}
    ${r.price ? field(t("marketplace:price"), formatADA(r.price, { fromUnit: "ada" })) + field(t("marketplace:comparison"), variation(r.discount)) : ""}
    ${field(t("portfolio:demoBalance"), formatADA(state.balance, { fromUnit: "ada" }))}
    ${action === "buy" ? field(state.balance < r.price ? t("wallet:insufficientShortfall") : t("portfolio:balanceAfterPurchase"), formatADA(Math.abs(state.balance - r.price), { fromUnit: "ada" })) : ""}
    ${action==="buy" ? `<section class="scenario">
      <b>${esc(t("portfolio:scenario"))}</b>
      ${r.symbol==="ADA" ? "" : `<label for="change">${esc(t("portfolio:assetChange"))}<span id="changeLabel"></span></label>
      <input id="change" type="range" min="-50" max="50" value="${Number(change)}" step="1">`}
      <div id="forecast" aria-live="polite"></div>
      <small>${esc(t("portfolio:scenarioHint"))}</small>
    </section>` : ""}
    <p>${esc(t("common:localSimulationNote"))}</p>
    ${action === "sell"
      ? `<button type="button" id="claim" ${r.available ? "" : "disabled"}>${esc(t("vesting:withdrawAvailable"))}</button>
      <label>${esc(t("marketplace:askPriceAda"))}<input name="price" type="number" min="1" step="1" value="${esc(draftPrice)}" required></label>
      <output>${esc(t("marketplace:enterPricePrompt"))}</output>`
      : ""}
    <button class="primary" ${action === "buy" && state.balance < r.price ? "disabled" : ""}>${esc(ctaByAction[action])}</button>`,
    (data) => {
      transact(state, id, action, Number(data.get("price")));
      page = "mine";
    },
    { kind: "detail", id },
  );

  if (action==="buy") {
    const slider = $("#change");
    const update = () => {
      const delta = slider?.valueAsNumber ?? 0;
      if(slider) $("#changeLabel").textContent=percent(delta);
      const result=estimateReturn(r,delta);
      $("#forecast").innerHTML=field(t("portfolio:atEnd"),ada(result.value))+
        field(t("portfolio:netChange"),ada(result.difference))+
        field(t("marketplace:impliedReturnToEnd"),percent(result.returnPct));
    };
    if(slider) slider.oninput=update;
    update();
  }
  const price = $('input[name="price"]');
  if (price) {
    const updatePreview = () => {
      $("output").textContent = price.validity.valid && price.value !== ""
        ? variation(relativePrice(price.valueAsNumber, r.spot))
        : price.value === ""
          ? t("marketplace:enterPricePrompt")
          : t("errors:invalidWholeAdaPrice");
    };
    price.oninput = updatePreview;
    if (draftPrice) updatePreview();
  }
  if ($("#claim")) {
    $("#claim").onclick = () => {
      transact(state, id, "claim");
      activeModal = null;
      dialog.close();
      save({ kind: "history", entry: state.history[0] });
    };
  }
}

$("#close").onclick = () => {
  activeModal = null;
  dialog.close();
};
dialog.addEventListener("close", () => {
  activeModal = null;
});

$("#demo").onclick = () => openDemoModal();

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || b.id === "claim" || b.id === "theme" || b.closest(".vm-lang")) return;
  lastNotice = null;
  if (b.dataset.filter) {
    const key = b.dataset.filter;
    if (filters.has(key)) filters.delete(key);
    else filters.add(key);
  } else if (b.id === "compact") {
    compact = !compact;
  } else if (b.id === "clearFilters") {
    clearFilters();
  } else if (b.dataset.page || b.id === "reset") {
    clearFilters();
    page = b.dataset.page || "market";
    favorites = false;
    search.value = "";
  } else if (b.id === "all" || b.id === "stars") {
    favorites = b.id === "stars";
  } else if (b.dataset.star) {
    const id = Number(b.dataset.star);
    state.stars = state.stars.includes(id) ? state.stars.filter((x) => x !== id) : [...state.stars, id];
    return save(null);
  } else if (b.dataset.id) {
    return details(Number(b.dataset.id));
  } else {
    return;
  }
  render();
});

search.oninput = sort.onchange = render;

mountLanguageSelector($("#langSelectorSlot"), { i18n: defaultI18n });

onLanguageChange(() => {
  if (dialog.open && activeModal) {
    if (activeModal.kind === "detail") {
      const draftPrice = $('input[name="price"]')?.value ?? "";
      details(activeModal.id, draftPrice, $("#change")?.valueAsNumber ?? 0);
    } else if (activeModal.kind === "create") {
      const draft = {
        amount: $('input[name="amount"]')?.value ?? "",
        days: $('input[name="days"]')?.value ?? "30",
      };
      openCreateModal(draft);
    } else if (activeModal.kind === "demo") {
      openDemoModal();
    }
  }
  render();
});

try {
  if (firstVisit) save(null);
  else render();
} finally {
  document.documentElement.classList.remove("vm-i18n-pending");
}
