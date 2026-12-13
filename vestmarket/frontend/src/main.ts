import {
  BlockfrostProvider,
  BrowserWallet,
  resolveScriptHash,
  scriptAddress,
  serializeAddressObj,
  UTxO,
  YaciProvider,
} from "@meshsdk/core";

import {
  addressToCredential,
  computeClaimable,
  computeProtocolFee,
  decodeListingDatum,
  decodeSettingsDatum,
  decodeVestingDatum,
  getUtxoQuantity,
  hasBundledBlueprint,
  LANGUAGE_VERSION,
  ListingDatum,
  SETTINGS_TOKEN_NAME_HEX,
  SettingsDatum,
  VESTING_RIGHT_TOKEN_NAME_HEX,
  VestingDatum,
  VestMarketContract,
  VestMarketProvider,
} from "../../off-chain/src/contract.js";
import {
  adaInputToLovelace,
  evaluateOtcOffer,
  hexToAscii,
  matchesDeployment,
  parseSeedInput,
  safeValidFromMs,
  shortHex,
} from "./helpers.js";
import {
  applyDomTranslations,
  defaultI18n,
  formatADA,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPercentage,
  formatTokenAmount,
  getLanguage,
  initI18n,
  onLanguageChange,
  t,
  translateError,
} from "./i18n/index.js";
import { mountLanguageSelector } from "./i18n/language-selector.js";

type RuntimeConfig = {
  providerKind: "blockfrost" | "yaci";
  network: "preview" | "preprod" | "mainnet";
  ready: boolean;
  providerUrl: string;
  yaciAdminUrl: string | null;
  missingReason: string | null;
  missingReasonCode?: string | null;
  manifest: {
    hasBlueprint: boolean;
    blueprintValidators: number;
    deployment?: {
      network: string;
      dryRun: boolean;
      validators?: {
        settings?: {
          seedTxHash: string;
          seedOutputIndex: number;
          policyId: string;
          address: string;
        };
      };
    } | null;
  };
};

type VestingRow = {
  utxo: UTxO;
  datum: VestingDatum;
  lockedAmount: bigint;
  claimable: bigint;
  unvested: bigint;
};

type ListingRow = {
  utxo: UTxO;
  datum: ListingDatum;
  pairedVesting: VestingRow | null;
};

type StructuredLogEntry = {
  ts: number;
  key: string;
  vars?: Record<string, string | number>;
};

const STORAGE_POLICIES_KEY = "vestmarket.watchedPolicies.v1";
const THEME_STORAGE_KEY = "vestmarket.theme";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element #${id}`);
  return node as T;
}

class VestMarketApp {
  private runtime?: RuntimeConfig;
  private provider?: VestMarketProvider;
  private wallet?: BrowserWallet;
  private walletAddress = "";
  private walletPaymentHash = "";
  private walletUtxos: UTxO[] = [];
  private detectedWalletsCount = 0;
  private watchedPolicies = new Set<string>();
  private vestingRows: VestingRow[] = [];
  private listingRows: ListingRow[] = [];
  private activeSettingsUtxo: UTxO | null = null;
  private activeSettingsDatum: SettingsDatum | null = null;
  private bannerSpec: { key: string; vars?: Record<string, string | number> } | null = null;
  private logEntries: StructuredLogEntry[] = [{ ts: Date.now(), key: "activity:ready" }];

  private readonly offlineContract = hasBundledBlueprint()
    ? new VestMarketContract({
        network: "preprod",
        wallet: undefined as never,
      })
    : null;

  async init(): Promise<void> {
    initI18n({ titleKey: "navigation:appPageTitle" });
    try {
      this.initTheme();
      mountLanguageSelector(el<HTMLElement>("langSelectorSlot"), { i18n: defaultI18n });
      applyDomTranslations(document);
      this.loadWatchedPolicies();
      this.bindEvents();
      onLanguageChange(() => this.handleLanguageChange());
      await this.loadRuntimeConfig();
      await this.populateWallets();
      this.renderContractSummary();
      this.renderLogs();
      await this.refreshAll();
    } finally {
      document.documentElement.classList.remove("vm-i18n-pending");
    }
  }

  private initTheme(): void {
    let preferred: string | null = null;
    try {
      preferred = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      preferred = null;
    }
    this.applyTheme(preferred === "light");
  }

  private applyTheme(isLight: boolean): void {
    document.documentElement.classList.toggle("light", isLight);
    document.documentElement.classList.toggle("dark", !isLight);
    const btn = el<HTMLButtonElement>("themeBtn");
    btn.setAttribute("aria-pressed", String(!isLight));
    btn.textContent = isLight
      ? `☾ ${t("navigation:darkMode")}`
      : `☀ ${t("navigation:lightMode")}`;
  }

  private handleLanguageChange(): void {
    applyDomTranslations(document);
    this.applyTheme(document.documentElement.classList.contains("light"));
    this.renderChainBadge();
    this.renderBanner();
    this.renderContractSummary();
    this.renderWalletButtonAndEmptySelect();
    this.renderAllTabs();
    this.renderLogs();
  }

  private loadWatchedPolicies(): void {
    try {
      const raw = localStorage.getItem(STORAGE_POLICIES_KEY);
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          for (const item of list) {
            if (typeof item === "string" && /^[0-9a-f]{56}$/i.test(item)) {
              this.watchedPolicies.add(item.toLowerCase());
            }
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  private saveWatchedPolicy(policyId: string): void {
    const clean = policyId.trim().toLowerCase();
    if (!/^[0-9a-f]{56}$/.test(clean)) return;
    this.watchedPolicies.add(clean);
    try {
      localStorage.setItem(
        STORAGE_POLICIES_KEY,
        JSON.stringify([...this.watchedPolicies]),
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  private logKey(key: string, vars?: Record<string, string | number>): void {
    this.logEntries.unshift({ ts: Date.now(), key, vars });
    if (this.logEntries.length > 100) this.logEntries.length = 100;
    this.renderLogs();
  }

  private renderLogs(): void {
    const box = el<HTMLPreElement>("activityLog");
    if (this.logEntries.length === 0) {
      box.textContent = "";
      return;
    }
    box.textContent = this.logEntries
      .map((entry) => {
        const stamp = formatDateTime(entry.ts, { dateStyle: "short", timeStyle: "medium" });
        return `[${stamp}] ${t(entry.key, entry.vars)}`;
      })
      .join("\n");
  }

  private setBanner(spec: { key: string; vars?: Record<string, string | number> } | null): void {
    this.bannerSpec = spec;
    this.renderBanner();
  }

  private renderBanner(): void {
    const banner = el<HTMLElement>("bannerArea");
    if (!this.bannerSpec) {
      banner.classList.add("hidden");
      banner.textContent = "";
      return;
    }
    banner.textContent = t(this.bannerSpec.key, this.bannerSpec.vars);
    banner.classList.remove("hidden");
  }

  private bindEvents(): void {
    for (const tabBtn of document.querySelectorAll<HTMLButtonElement>(".tab")) {
      tabBtn.addEventListener("click", () => {
        const target = tabBtn.dataset.tab!;
        document
          .querySelectorAll(".tab")
          .forEach((b) => b.classList.toggle("active", b === tabBtn));
        document
          .querySelectorAll(".tab-panel")
          .forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
      });
    }

    el<HTMLButtonElement>("themeBtn").addEventListener("click", () => {
      const nextLight = !document.documentElement.classList.contains("light");
      this.applyTheme(nextLight);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, nextLight ? "light" : "dark");
      } catch {
        // Ignore storage errors
      }
    });

    el<HTMLButtonElement>("connectBtn").addEventListener("click", () => {
      void this.connectSelectedWallet();
    });

    el<HTMLButtonElement>("refreshBtn").addEventListener("click", () => {
      this.renderContractSummary();
      void this.refreshAll();
    });

    el<HTMLSelectElement>("lockAssetType").addEventListener("change", (ev) => {
      const mode = (ev.target as HTMLSelectElement).value;
      el<HTMLElement>("lockTokenFields").classList.toggle("hidden", mode !== "TOKEN");
    });

    el<HTMLFormElement>("lockForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleLockPosition();
    });

    el<HTMLFormElement>("watchForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      const input = el<HTMLInputElement>("watchPolicyInput").value.trim().toLowerCase();
      if (!/^[0-9a-f]{56}$/.test(input)) {
        this.logKey("errors:invalidPolicyId");
        return;
      }
      this.saveWatchedPolicy(input);
      el<HTMLInputElement>("watchPolicyInput").value = "";
      this.renderWalletNfts();
      this.renderClaimTab();
      this.logKey("notifications:trackingPolicy", { policy: shortHex(input) });
    });

    el<HTMLFormElement>("listForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleCreateListing();
    });

    for (const id of ["listPriceNumInput", "listPriceDenInput", "spotPriceInput"]) {
      el<HTMLInputElement>(id).addEventListener("input", () => {
        this.updateListFeePreview();
        this.renderMarketplaceTab();
      });
    }

    el<HTMLFormElement>("deploySettingsForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleDeploySettings();
    });

    el<HTMLFormElement>("proposeSettingsForm").addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.handleProposeSettings();
    });

    el<HTMLButtonElement>("execSettingsBtn").addEventListener("click", () => {
      void this.handleExecuteSettings();
    });

    el<HTMLButtonElement>("cancelSettingsBtn").addEventListener("click", () => {
      void this.handleCancelSettings();
    });

    el<HTMLButtonElement>("clearLogBtn").addEventListener("click", () => {
      this.logEntries = [];
      this.renderLogs();
    });
  }

  private renderChainBadge(): void {
    const badge = el<HTMLElement>("chainBadge");
    if (!this.runtime) {
      badge.className = "pill pill-muted";
      badge.textContent = t("wallet:loadingNetwork");
      return;
    }
    if (this.runtime.ready) {
      badge.className = "pill pill-ok";
      badge.textContent = t("wallet:proxyStatus", {
        network: this.runtime.network.toUpperCase(),
        provider: this.runtime.providerKind.toUpperCase(),
      });
    } else {
      badge.className = "pill pill-warn";
      badge.textContent = t("wallet:readOnlyUnconfigured", {
        network: this.runtime.network.toUpperCase(),
      });
    }
  }

  private async loadRuntimeConfig(): Promise<void> {
    const res = await fetch("/api/config");
    this.runtime = (await res.json()) as RuntimeConfig;
    this.renderChainBadge();

    if (this.runtime.ready) {
      const absUrl = window.location.origin + this.runtime.providerUrl;
      if (this.runtime.providerKind === "yaci") {
        const adminUrl = this.runtime.yaciAdminUrl
          ? window.location.origin + this.runtime.yaciAdminUrl
          : undefined;
        this.provider = new YaciProvider(absUrl, adminUrl) as unknown as VestMarketProvider;
      } else {
        this.provider = new BlockfrostProvider(absUrl) as unknown as VestMarketProvider;
      }
      this.setBanner(null);
    } else {
      this.setBanner(
        this.runtime.missingReasonCode === "MISSING_PROVIDER_CONFIG" || !this.runtime.missingReason
          ? { key: "errors:missingProviderConfig" }
          : { key: "errors:missingProviderConfig" },
      );
    }

    if (!this.runtime.manifest.hasBlueprint) {
      this.setBanner({ key: "errors:noBlueprint" });
    }

    const deployment = this.runtime.manifest.deployment;
    if (!matchesDeployment(this.runtime.network, deployment)) {
      this.logKey("notifications:manifestMismatch");
      return;
    }
    const depSettings = deployment?.validators?.settings;
    if (depSettings) {
      if (depSettings.seedTxHash) {
        el<HTMLInputElement>("settingsSeedInput").value =
          `${depSettings.seedTxHash}#${depSettings.seedOutputIndex}`;
      }
      if (depSettings.policyId) {
        el<HTMLInputElement>("settingsPolicyInput").value = depSettings.policyId;
      }
    }
  }

  private renderWalletButtonAndEmptySelect(): void {
    const btn = el<HTMLButtonElement>("connectBtn");
    if (this.walletAddress) {
      btn.textContent = shortHex(this.walletAddress, 12, 6);
      btn.className = "btn btn-secondary";
    } else {
      btn.textContent = t("wallet:connectWallet");
      btn.className = "btn btn-primary";
    }

    if (this.detectedWalletsCount === 0) {
      const select = el<HTMLSelectElement>("walletSelect");
      if (select.options.length > 0 && select.options[0]!.value === "") {
        select.options[0]!.textContent = t("wallet:noCip30Detected");
      }
    }
  }

  private async populateWallets(): Promise<void> {
    const select = el<HTMLSelectElement>("walletSelect");
    const connectBtn = el<HTMLButtonElement>("connectBtn");
    const wallets = await BrowserWallet.getAvailableWallets().catch(() => []);
    this.detectedWalletsCount = wallets.length;
    select.innerHTML = "";
    if (wallets.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = t("wallet:noCip30Detected");
      select.appendChild(opt);
      connectBtn.disabled = true;
      return;
    }
    for (const w of wallets) {
      const opt = document.createElement("option");
      opt.value = w.id;
      opt.textContent = w.name;
      select.appendChild(opt);
    }
    connectBtn.disabled = false;
  }

  private async connectSelectedWallet(): Promise<void> {
    const walletId = el<HTMLSelectElement>("walletSelect").value;
    if (!walletId || !this.runtime) return;
    try {
      const wallet = await BrowserWallet.enable(walletId);
      if ((await wallet.getNetworkId()) !== this.getNetworkId()) {
        throw new Error(t("wallet:switchWalletNetwork", { network: this.runtime.network }));
      }
      const address = await wallet.getChangeAddress();
      const cred = addressToCredential(address);
      this.wallet = wallet;
      this.walletAddress = address;
      this.walletPaymentHash = cred.type === "KEY" ? cred.hash : "";
      this.renderWalletButtonAndEmptySelect();
      this.logKey("wallet:connectedDetail", { walletId, address: this.walletAddress });
      await this.refreshAll();
    } catch (err) {
      this.logKey("errors:walletConnectionFailed", {
        reason: translateError(err),
      });
    }
  }

  private getNetworkId(): 0 | 1 {
    return this.runtime?.network === "mainnet" ? 1 : 0;
  }

  private getContract(): VestMarketContract {
    if (!hasBundledBlueprint()) {
      throw new Error(t("errors:blueprintNotBundled"));
    }
    return new VestMarketContract({
      provider: this.provider,
      network: this.runtime?.network ?? "preprod",
      wallet: this.wallet as never,
    });
  }

  private getResolvedSettingsTarget(): {
    settingsSeed?: { txHash: string; outputIndex: number };
    settingsPolicyId?: string;
    settingsAddress?: string;
    marketAddress?: string;
  } {
    if (!this.offlineContract) return {};
    const seedRaw = el<HTMLInputElement>("settingsSeedInput").value.trim();
    const policyInput = el<HTMLInputElement>("settingsPolicyInput").value.trim().toLowerCase();

    if (seedRaw) {
      try {
        const seed = parseSeedInput(seedRaw);
        const scripts = this.offlineContract.getSettingsScripts(seed);
        return {
          settingsSeed: seed,
          settingsPolicyId: scripts.settingsPolicyId,
          settingsAddress: scripts.settingsAddress,
          marketAddress: scripts.marketAddress,
        };
      } catch {
        // Fall through to policy ID override
      }
    }

    if (/^[0-9a-f]{56}$/.test(policyInput)) {
      const marketScript = this.offlineContract.vestingMarketCbor(policyInput);
      const networkId = this.getNetworkId();
      const marketAddress = serializeAddressObj(
        scriptAddress(resolveScriptHash(marketScript, LANGUAGE_VERSION)),
        networkId,
      );
      const settingsAddress = serializeAddressObj(
        scriptAddress(policyInput),
        networkId,
      );
      return {
        settingsPolicyId: policyInput,
        settingsAddress,
        marketAddress,
      };
    }

    return {};
  }

  private renderContractSummary(): void {
    const target = el<HTMLElement>("contractSummary");
    if (!this.offlineContract) {
      target.textContent = t("errors:blueprintMissingShort");
      return;
    }
    const core = this.offlineContract.getCoreAddresses();
    const resolved = this.getResolvedSettingsTarget();
    const parts = [
      `linear_vesting: ${core.linearVestingAddress}`,
      `unspendable: ${core.unspendableAddress}`,
    ];
    if (resolved.settingsPolicyId) {
      parts.push(`settings_policy: ${resolved.settingsPolicyId}`);
    }
    if (resolved.marketAddress) {
      parts.push(`vesting_market: ${resolved.marketAddress}`);
    }
    target.textContent = parts.join("  |  ");
  }

  private async refreshAll(): Promise<void> {
    this.renderContractSummary();
    if (this.wallet) {
      try {
        this.walletUtxos = await this.wallet.getUtxos();
        for (const u of this.walletUtxos) {
          for (const asset of u.output.amount) {
            if (
              asset.unit !== "lovelace" &&
              asset.unit.endsWith(VESTING_RIGHT_TOKEN_NAME_HEX) &&
              asset.unit.length === 56 + VESTING_RIGHT_TOKEN_NAME_HEX.length
            ) {
              this.saveWatchedPolicy(asset.unit.slice(0, 56));
            }
          }
        }
      } catch (err) {
        this.logKey("errors:readWalletUtxosFailed", {
          reason: translateError(err),
        });
      }
    } else {
      this.walletUtxos = [];
    }

    if (!this.provider || !this.offlineContract) {
      this.vestingRows = [];
      this.listingRows = [];
      this.activeSettingsUtxo = null;
      this.activeSettingsDatum = null;
      this.renderAllTabs();
      return;
    }

    const networkId = this.getNetworkId();
    const nowMs = Date.now();
    const core = this.offlineContract.getCoreAddresses();
    const resolved = this.getResolvedSettingsTarget();

    try {
      const rawVesting = await this.provider.fetchAddressUTxOs(core.linearVestingAddress);
      this.vestingRows = rawVesting
        .filter((u) => Boolean(u.output.plutusData))
        .map((utxo) => {
          const datum = decodeVestingDatum(utxo.output.plutusData!);
          const vestedUnit =
            datum.vestedPolicy === ""
              ? "lovelace"
              : datum.vestedPolicy + datum.vestedAssetNameHex;
          const lockedAmount = getUtxoQuantity(utxo, vestedUnit);
          const { unvested, claimable } = computeClaimable(
            datum.totalAmount,
            lockedAmount,
            datum.startTimeMs,
            datum.endTimeMs,
            nowMs,
          );
          return { utxo, datum, lockedAmount, claimable, unvested };
        });
    } catch (err) {
      this.vestingRows = [];
      this.logKey("errors:queryVestingFailed", {
        reason: translateError(err),
      });
    }

    this.activeSettingsUtxo = null;
    this.activeSettingsDatum = null;
    if (resolved.settingsAddress && resolved.settingsPolicyId) {
      try {
        const settingsUnit = resolved.settingsPolicyId + SETTINGS_TOKEN_NAME_HEX;
        const sUtxos = await this.provider.fetchAddressUTxOs(resolved.settingsAddress);
        const match = sUtxos.find(
          (u) =>
            Boolean(u.output.plutusData) && getUtxoQuantity(u, settingsUnit) === 1n,
        );
        if (match) {
          this.activeSettingsUtxo = match;
          this.activeSettingsDatum = decodeSettingsDatum(
            match.output.plutusData!,
            networkId,
          );
        }
      } catch (err) {
        this.logKey("errors:querySettingsFailed", {
          reason: translateError(err),
        });
      }
    }

    this.listingRows = [];
    if (resolved.marketAddress) {
      try {
        const mUtxos = await this.provider.fetchAddressUTxOs(resolved.marketAddress);
        this.listingRows = mUtxos
          .filter((u) => Boolean(u.output.plutusData))
          .map((utxo) => {
            const datum = decodeListingDatum(utxo.output.plutusData!, networkId);
            this.saveWatchedPolicy(datum.nftPolicy);
            const routerHash = this.routerHashForPolicy(datum.nftPolicy);
            const pairedVesting =
              this.vestingRows.find(
                (v) =>
                  v.utxo.input.txHash === datum.vestingUtxo.txHash &&
                  v.utxo.input.outputIndex === datum.vestingUtxo.outputIndex,
              ) ??
              this.vestingRows.find(
                (v) =>
                  v.datum.beneficiary.type === "SCRIPT" &&
                  v.datum.beneficiary.hash === routerHash,
              ) ??
              null;
            return { utxo, datum, pairedVesting };
          });
      } catch (err) {
        this.logKey("errors:queryMarketFailed", {
          reason: translateError(err),
        });
      }
    }

    this.renderAllTabs();
  }

  private routerHashForPolicy(rightPolicyId: string): string {
    if (!this.offlineContract) return "";
    const routerCode = this.offlineContract.vestingClaimRouterCbor(rightPolicyId);
    return resolveScriptHash(routerCode, LANGUAGE_VERSION);
  }

  private findOwnedRightUtxos(): { policyId: string; unit: string; utxo: UTxO }[] {
    const out: { policyId: string; unit: string; utxo: UTxO }[] = [];
    for (const u of this.walletUtxos) {
      for (const a of u.output.amount) {
        if (
          a.unit !== "lovelace" &&
          BigInt(a.quantity) > 0n &&
          a.unit.endsWith(VESTING_RIGHT_TOKEN_NAME_HEX) &&
          a.unit.length === 56 + VESTING_RIGHT_TOKEN_NAME_HEX.length
        ) {
          out.push({ policyId: a.unit.slice(0, 56), unit: a.unit, utxo: u });
        }
      }
    }
    return out;
  }

  private renderAllTabs(): void {
    this.renderWalletNfts();
    this.renderVestingPositions();
    this.updateListFeePreview();
    this.renderMarketplaceTab();
    this.renderClaimTab();
    this.renderSettingsTab();
  }

  private renderWalletNfts(): void {
    const box = el<HTMLElement>("walletNftList");
    const owned = this.findOwnedRightUtxos();
    if (owned.length === 0) {
      box.innerHTML = `<p class="muted">${esc(
        this.wallet ? t("portfolio:noOwnedNfts") : t("portfolio:connectForNfts"),
      )}</p>`;
      return;
    }

    box.innerHTML = owned
      .map(({ policyId, utxo }) => {
        const routerHash = this.routerHashForPolicy(policyId);
        const paired = this.vestingRows.find(
          (v) =>
            v.datum.beneficiary.type === "SCRIPT" &&
            v.datum.beneficiary.hash === routerHash,
        );
        const refText = paired
          ? `${shortHex(paired.utxo.input.txHash, 8, 6)}#${paired.utxo.input.outputIndex}`
          : t("common:notFoundOnChain");
        return `
          <div class="position-card">
            <div class="kv-row"><span class="k">${esc(t("portfolio:rightPolicy"))}</span><span class="v">${esc(shortHex(policyId))}</span></div>
            <div class="kv-row"><span class="k">${esc(t("portfolio:nftUtxo"))}</span><span class="v">${esc(shortHex(utxo.input.txHash, 8, 6))}#${utxo.input.outputIndex}</span></div>
            <div class="kv-row"><span class="k">${esc(t("portfolio:pairedVesting"))}</span><span class="v">${esc(refText)}</span></div>
            <div class="btn-row">
              <button class="btn btn-secondary" data-prefill-list="${esc(policyId)}" data-prefill-ref="${paired ? esc(`${paired.utxo.input.txHash}#${paired.utxo.input.outputIndex}`) : ""}">
                ${esc(t("marketplace:prefillListing"))}
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    for (const btn of box.querySelectorAll<HTMLButtonElement>("[data-prefill-list]")) {
      btn.addEventListener("click", () => {
        el<HTMLInputElement>("listPolicyInput").value = btn.dataset.prefillList ?? "";
        el<HTMLInputElement>("listVestingRefInput").value = btn.dataset.prefillRef ?? "";
        document.querySelector<HTMLButtonElement>('.tab[data-tab="market"]')?.click();
      });
    }
  }

  private renderVestingPositions(): void {
    const box = el<HTMLElement>("vestingPositionsList");
    if (this.vestingRows.length === 0) {
      box.innerHTML = `<p class="muted">${esc(t("vesting:noActiveUtxos"))}</p>`;
      return;
    }
    const now = Date.now();
    const ownedMap = new Map(
      this.findOwnedRightUtxos().map((item) => [
        this.routerHashForPolicy(item.policyId),
        item,
      ]),
    );

    box.innerHTML = this.vestingRows
      .map((row) => {
        const d = row.datum;
        const isAda = d.vestedPolicy === "";
        const unitLabel = isAda ? "ADA" : hexToAscii(d.vestedAssetNameHex);
        const amtLabel = isAda
          ? `${formatADA(row.lockedAmount, { fromUnit: "lovelace" })} / ${formatADA(d.totalAmount, { fromUnit: "lovelace" })}`
          : `${formatTokenAmount(row.lockedAmount, { decimals: 0 })} / ${formatTokenAmount(d.totalAmount, { decimals: 0, symbol: unitLabel })}`;
        const elapsedPct =
          now <= d.startTimeMs
            ? 0
            : now >= d.endTimeMs
              ? 100
              : Math.round(((now - d.startTimeMs) / (d.endTimeMs - d.startTimeMs)) * 100);
        const routerOwner =
          d.beneficiary.type === "SCRIPT" ? ownedMap.get(d.beneficiary.hash) : undefined;
        const isLocker =
          Boolean(this.walletPaymentHash) &&
          d.locker.type === "KEY" &&
          d.locker.hash === this.walletPaymentHash;
        const canRecover = isLocker && now > d.recoveryTimeMs;
        const utxoRef = `${row.utxo.input.txHash}#${row.utxo.input.outputIndex}`;

        const progressSummary = `${formatPercentage(elapsedPct)} (${t("vesting:endsIn", {
          duration: formatDuration(d.endTimeMs - now),
        })})`;
        const roleLabel = routerOwner
          ? t("portfolio:roleNftHolder")
          : isLocker
            ? t("portfolio:roleLocker")
            : t("portfolio:roleObserver");
        const recoveryDateText = formatDateTime(d.recoveryTimeMs, { includeTimeZoneName: true });

        return `
          <div class="position-card">
            <div class="kv-row"><span class="k">${esc(t("vesting:vestingUtxoLabel"))}</span><span class="v">${esc(shortHex(row.utxo.input.txHash, 8, 6))}#${row.utxo.input.outputIndex}</span></div>
            <div class="kv-row"><span class="k">${esc(t("vesting:remainingTotal"))}</span><span class="v">${esc(amtLabel)}</span></div>
            <div class="kv-row"><span class="k">${esc(t("vesting:unlockedProgress"))}</span><span class="v">${esc(progressSummary)}</span></div>
            <div class="progress-track"><div class="progress-fill" style="width:${elapsedPct}%"></div></div>
            <div class="kv-row"><span class="k">${esc(t("vesting:recoveryAfter"))}</span><span class="v">${esc(recoveryDateText)}</span></div>
            <div class="kv-row"><span class="k">${esc(t("vesting:roleMatch"))}</span><span class="v">${esc(roleLabel)}</span></div>
            ${
              isLocker
                ? `<button class="btn btn-danger" data-cancel-vesting="${esc(utxoRef)}" ${canRecover && this.wallet && this.provider ? "" : "disabled"}>
                    ${esc(
                      canRecover
                        ? t("vesting:reclaimUnclaimedBtn")
                        : t("vesting:recoveryLockedBtn", {
                            duration: formatDuration(d.recoveryTimeMs - now),
                          }),
                    )}
                   </button>`
                : ""
            }
          </div>
        `;
      })
      .join("");

    for (const btn of box.querySelectorAll<HTMLButtonElement>("[data-cancel-vesting]")) {
      btn.addEventListener("click", () => {
        const ref = btn.dataset.cancelVesting!;
        const target = this.vestingRows.find(
          (r) => `${r.utxo.input.txHash}#${r.utxo.input.outputIndex}` === ref,
        );
        if (target) void this.handleCancelVesting(target.utxo);
      });
    }
  }

  private updateListFeePreview(): void {
    const preview = el<HTMLElement>("listFeePreview");
    try {
      const priceNum = BigInt(el<HTMLInputElement>("listPriceNumInput").value.trim());
      const priceDen = BigInt(el<HTMLInputElement>("listPriceDenInput").value.trim());
      const feeBps = this.activeSettingsDatum?.feeBps ?? 250;
      if (priceNum <= 0n || priceDen <= 0n) {
        preview.textContent = t("errors:priceFractionPositive");
        return;
      }
      const ask = (priceNum + priceDen - 1n) / priceDen;
      const fee = computeProtocolFee(ask, feeBps);
      preview.textContent = t("marketplace:effectiveAskPreview", {
        ask: formatADA(ask, { fromUnit: "lovelace" }),
        feeBps,
        fee: formatADA(fee, { fromUnit: "lovelace" }),
        net: formatADA(ask - fee, { fromUnit: "lovelace" }),
      });
    } catch {
      preview.textContent = t("errors:invalidIntegerFraction");
    }
  }

  private renderMarketplaceTab(): void {
    const box = el<HTMLElement>("marketListingsList");
    const strip = el<HTMLElement>("otcPreviewMetrics");
    const now = Date.now();
    const feeBps = this.activeSettingsDatum?.feeBps ?? 250;
    const spotPerUnit = Math.max(
      1,
      Number(el<HTMLInputElement>("spotPriceInput").value || "1"),
    );

    if (this.listingRows.length === 0) {
      box.innerHTML = `<p class="muted">${esc(t("marketplace:emptyOrderBook"))}</p>`;
      strip.innerHTML = `<span class="metric-note">${esc(t("marketplace:emptyBenchmark"))}</span>`;
      return;
    }

    strip.innerHTML = `<span class="metric-note">${esc(
      t("marketplace:benchmarkSummary", {
        count: this.listingRows.length,
        feeBps,
        feePct: formatPercentage(feeBps / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      }),
    )}</span>`;

    box.innerHTML = this.listingRows
      .map((row) => {
        const d = row.datum;
        const v = row.pairedVesting;
        const isAda = !v || v.datum.vestedPolicy === "";
        const remaining = v ? v.lockedAmount : 0n;
        const endTimeMs = v ? v.datum.endTimeMs : now;

        const evalRes = evaluateOtcOffer({
          priceNum: d.priceNum,
          priceDen: d.priceDen,
          feeBps,
          remainingLocked: remaining,
          isAda,
          spotPricePerUnitLovelace: spotPerUnit,
          nowMs: now,
          endTimeMs,
        });

        const isSeller = Boolean(this.walletAddress) && d.sellerAddress === this.walletAddress;
        const refKey = `${row.utxo.input.txHash}#${row.utxo.input.outputIndex}`;

        return `
          <div class="position-card">
            <div class="kv-row"><span class="k">${esc(t("portfolio:rightPolicy"))}</span><span class="v">${esc(shortHex(d.nftPolicy))}</span></div>
            <div class="kv-row"><span class="k">${esc(t("marketplace:seller"))}</span><span class="v">${esc(shortHex(d.sellerAddress, 12, 8))}</span></div>
            <div class="kv-row"><span class="k">${esc(t("marketplace:lockedBalance"))}</span><span class="v">${
              v
                ? isAda
                  ? esc(formatADA(remaining, { fromUnit: "lovelace" }))
                  : esc(formatTokenAmount(remaining, { decimals: 0, symbol: hexToAscii(v.datum.vestedAssetNameHex) }))
                : esc(t("marketplace:pairingPending"))
            }</span></div>

            <div class="metrics-grid">
              <div class="metric-box">
                <span class="label">${esc(t("marketplace:askPriceHeader"))}</span>
                <span class="val">${esc(formatADA(evalRes.askPriceLovelace, { fromUnit: "lovelace" }))}</span>
              </div>
              <div class="metric-box">
                <span class="label">${esc(t("marketplace:discountVsSpot"))}</span>
                <span class="val val-accent">${v ? esc(formatPercentage(evalRes.metrics.discountPct, { maximumFractionDigits: 2 })) : esc(t("common:unavailableShort"))}</span>
              </div>
              <div class="metric-box">
                <span class="label">${esc(t("marketplace:impliedReturnToEnd"))}</span>
                <span class="val val-amber">${v ? esc(formatPercentage(evalRes.metrics.impliedReturnPct, { maximumFractionDigits: 2 })) : esc(t("common:unavailableShort"))}</span>
              </div>
              <div class="metric-box">
                <span class="label">${esc(t("marketplace:annualizedApr"))}</span>
                <span class="val">${
                  v && evalRes.metrics.annualizedAprPct !== null
                    ? esc(formatPercentage(evalRes.metrics.annualizedAprPct, { maximumFractionDigits: 1 }))
                    : esc(t("marketplace:vestedNa"))
                }</span>
              </div>
            </div>

            <div class="kv-row"><span class="k">${esc(t("marketplace:feeSellerNet"))}</span><span class="v">${esc(formatADA(evalRes.protocolFeeLovelace, { fromUnit: "lovelace" }))} / ${esc(formatADA(evalRes.sellerNetLovelace, { fromUnit: "lovelace" }))}</span></div>
            <div class="kv-row"><span class="k">${esc(t("marketplace:endsIn"))}</span><span class="v">${v ? esc(formatDuration(endTimeMs - now)) : esc(t("common:unavailableShort"))}</span></div>

            <div class="btn-row">
              <button class="btn btn-primary" data-buy-listing="${esc(refKey)}" ${this.wallet && this.provider && this.activeSettingsUtxo ? "" : "disabled"}>
                ${esc(t("marketplace:buyRightNft"))}
              </button>
              ${
                isSeller
                  ? `<button class="btn btn-danger" data-cancel-listing="${esc(refKey)}" ${this.wallet && this.provider ? "" : "disabled"}>
                      ${esc(t("marketplace:cancelListingBtn"))}
                     </button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    for (const btn of box.querySelectorAll<HTMLButtonElement>("[data-buy-listing]")) {
      btn.addEventListener("click", () => {
        const key = btn.dataset.buyListing!;
        const match = this.listingRows.find(
          (r) => `${r.utxo.input.txHash}#${r.utxo.input.outputIndex}` === key,
        );
        if (match) void this.handleBuyListing(match.utxo);
      });
    }

    for (const btn of box.querySelectorAll<HTMLButtonElement>("[data-cancel-listing]")) {
      btn.addEventListener("click", () => {
        const key = btn.dataset.cancelListing!;
        const match = this.listingRows.find(
          (r) => `${r.utxo.input.txHash}#${r.utxo.input.outputIndex}` === key,
        );
        if (match) void this.handleCancelListing(match.utxo);
      });
    }
  }

  private renderClaimTab(): void {
    const box = el<HTMLElement>("claimPositionsList");
    const owned = this.findOwnedRightUtxos();
    if (owned.length === 0) {
      box.innerHTML = `<p class="muted">${esc(
        this.wallet ? t("vesting:noClaimableNftsConnected") : t("vesting:connectWalletToClaim"),
      )}</p>`;
      return;
    }

    const cards = owned.map(({ policyId, utxo: nftUtxo }) => {
      const routerHash = this.routerHashForPolicy(policyId);
      const paired = this.vestingRows.find(
        (v) =>
          v.datum.beneficiary.type === "SCRIPT" &&
          v.datum.beneficiary.hash === routerHash,
      );
      if (!paired) {
        return `
          <div class="position-card">
            <div class="kv-row"><span class="k">${esc(t("portfolio:rightPolicy"))}</span><span class="v">${esc(shortHex(policyId))}</span></div>
            <p class="muted">${esc(t("vesting:noPairedVestingForRouter", { router: shortHex(routerHash) }))}</p>
          </div>
        `;
      }
      const d = paired.datum;
      const isAda = d.vestedPolicy === "";
      const claimLabel = isAda
        ? formatADA(paired.claimable, { fromUnit: "lovelace" })
        : formatTokenAmount(paired.claimable, { decimals: 0, symbol: hexToAscii(d.vestedAssetNameHex) });
      const unvestedLabel = isAda
        ? formatADA(paired.unvested, { fromUnit: "lovelace" })
        : formatTokenAmount(paired.unvested, { decimals: 0, symbol: hexToAscii(d.vestedAssetNameHex) });
      const refKey = `${paired.utxo.input.txHash}#${paired.utxo.input.outputIndex}`;

      return `
        <div class="position-card">
          <div class="kv-row"><span class="k">${esc(t("portfolio:rightPolicy"))}</span><span class="v">${esc(shortHex(policyId))}</span></div>
          <div class="kv-row"><span class="k">${esc(t("vesting:claimRouterHash"))}</span><span class="v">${esc(shortHex(routerHash))}</span></div>
          <div class="kv-row"><span class="k">${esc(t("vesting:claimableNow"))}</span><span class="v val-accent">${esc(claimLabel)}</span></div>
          <div class="kv-row"><span class="k">${esc(t("vesting:unvestedRemaining"))}</span><span class="v">${esc(unvestedLabel)}</span></div>
          <button class="btn btn-primary" data-claim-ref="${esc(refKey)}" data-claim-policy="${esc(policyId)}" ${paired.claimable > 0n && this.wallet && this.provider ? "" : "disabled"}>
            ${esc(paired.claimable > 0n ? t("vesting:claimAmountBtn", { amount: claimLabel }) : t("vesting:nothingClaimable"))}
          </button>
        </div>
      `;
    });

    box.innerHTML = cards.join("");

    for (const btn of box.querySelectorAll<HTMLButtonElement>("[data-claim-ref]")) {
      btn.addEventListener("click", () => {
        const ref = btn.dataset.claimRef!;
        const policyId = btn.dataset.claimPolicy!;
        const paired = this.vestingRows.find(
          (v) => `${v.utxo.input.txHash}#${v.utxo.input.outputIndex}` === ref,
        );
        const nft = this.findOwnedRightUtxos().find((n) => n.policyId === policyId);
        if (paired && nft) {
          void this.handleClaim(paired, nft.utxo, policyId);
        }
      });
    }
  }

  private renderSettingsTab(): void {
    const panel = el<HTMLElement>("settingsStatusPanel");
    if (!this.activeSettingsDatum || !this.activeSettingsUtxo) {
      panel.innerHTML = `<p class="muted">${esc(t("settings:noActiveSettings"))}</p>`;
      return;
    }

    const s = this.activeSettingsDatum;
    const now = Date.now();
    const pendingHtml = s.pendingUpdate
      ? `
        <div class="position-card">
          <div class="kv-row"><span class="k">${esc(t("settings:pendingFee"))}</span><span class="v val-amber">${formatNumber(s.pendingUpdate.newFeeBps, { maximumFractionDigits: 0 })} bps</span></div>
          <div class="kv-row"><span class="k">${esc(t("settings:pendingTreasury"))}</span><span class="v">${esc(shortHex(s.pendingUpdate.newTreasuryAddress, 12, 8))}</span></div>
          <div class="kv-row"><span class="k">${esc(t("settings:pendingDelay"))}</span><span class="v">${formatNumber(s.pendingUpdate.newDelayMs, { maximumFractionDigits: 0 })} ms</span></div>
          <div class="kv-row"><span class="k">${esc(t("settings:effectiveAfter"))}</span><span class="v">${esc(formatDateTime(s.pendingUpdate.effectiveAfterMs, { includeTimeZoneName: true }))} (${esc(formatDuration(s.pendingUpdate.effectiveAfterMs - now))})</span></div>
        </div>
      `
      : `<p class="muted">${esc(t("settings:noPendingUpdate"))}</p>`;

    panel.innerHTML = `
      <div class="position-card">
        <div class="kv-row"><span class="k">${esc(t("settings:settingsUtxo"))}</span><span class="v">${esc(shortHex(this.activeSettingsUtxo.input.txHash, 8, 6))}#${this.activeSettingsUtxo.input.outputIndex}</span></div>
        <div class="kv-row"><span class="k">${esc(t("settings:protocolFee"))}</span><span class="v val-accent">${formatNumber(s.feeBps, { maximumFractionDigits: 0 })} bps (${esc(formatPercentage(s.feeBps / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))})</span></div>
        <div class="kv-row"><span class="k">${esc(t("settings:treasuryAddress"))}</span><span class="v">${esc(s.treasuryAddress)}</span></div>
        <div class="kv-row"><span class="k">${esc(t("settings:adminCredential"))}</span><span class="v">${esc(s.admin.type)}:${esc(shortHex(s.admin.hash))}</span></div>
        <div class="kv-row"><span class="k">${esc(t("settings:updateTimelock"))}</span><span class="v">${formatNumber(s.updateDelayMs, { maximumFractionDigits: 0 })} ms (${esc(formatDuration(s.updateDelayMs))})</span></div>
      </div>
      ${pendingHtml}
    `;
  }

  private async signAndSubmit(action: string, signAndSend: () => Promise<string>): Promise<void> {
    try {
      this.logKey("notifications:txSigning", { action });
      const txHash = await signAndSend();
      this.logKey("notifications:txSubmittedDetail", { action, txHash });
      await this.refreshAll();
    } catch (err) {
      this.logKey("errors:txFailedDetail", {
        action,
        reason: translateError(err),
      });
    }
  }

  private async handleLockPosition(): Promise<void> {
    if (!this.wallet || !this.provider) {
      this.logKey("errors:connectWalletAndProvider");
      return;
    }
    const assetType = el<HTMLSelectElement>("lockAssetType").value;
    const rawAmount = el<HTMLInputElement>("lockAmountInput").value.trim();
    let totalAmount: bigint;
    try {
      totalAmount =
        assetType === "ADA" ? adaInputToLovelace(rawAmount, getLanguage()) : BigInt(rawAmount);
      if (totalAmount <= 0n) throw new Error("NON_POSITIVE_NUMBER");
    } catch (err) {
      this.logKey("errors:txFailedDetail", {
        action: "LockVestingPosition",
        reason: translateError(err),
      });
      return;
    }

    const vestedPolicy =
      assetType === "ADA"
        ? ""
        : el<HTMLInputElement>("lockPolicyInput").value.trim().toLowerCase();
    const vestedAssetNameHex =
      assetType === "ADA"
        ? ""
        : el<HTMLInputElement>("lockAssetHexInput").value.trim().toLowerCase();

    const startOffsetMin = Number(el<HTMLInputElement>("lockStartOffsetInput").value || "0");
    const durationMin = Number(el<HTMLInputElement>("lockDurationInput").value || "60");
    const recoveryExtraMin = Number(el<HTMLInputElement>("lockRecoveryInput").value || "120");
    const now = Date.now();
    const startTimeMs = now + startOffsetMin * 60_000;
    const endTimeMs = startTimeMs + durationMin * 60_000;
    const recoveryTimeMs = endTimeMs + recoveryExtraMin * 60_000;
    const initialHolderAddress =
      el<HTMLInputElement>("lockHolderInput").value.trim() || this.walletAddress;

    await this.signAndSubmit("LockVestingPosition", async () => {
      const contract = this.getContract();
      const { built, scripts } = await contract.lockVestingPosition({
        lockerAddress: this.walletAddress,
        initialHolderAddress,
        startTimeMs,
        endTimeMs,
        recoveryTimeMs,
        vestedPolicy,
        vestedAssetNameHex,
        totalAmount,
      });
      await built.sign();
      await built.submit();
      this.saveWatchedPolicy(scripts.rightPolicyId);
      this.logKey("notifications:mintedRightPolicy", { policyId: scripts.rightPolicyId });
      return built.txHash;
    });
  }

  private async handleCreateListing(): Promise<void> {
    if (!this.wallet || !this.provider) {
      this.logKey("errors:connectWalletAndProvider");
      return;
    }
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsPolicyId) {
      this.logKey("errors:enterSettingsFirst");
      return;
    }
    const rightPolicyId = el<HTMLInputElement>("listPolicyInput").value.trim().toLowerCase();
    let vestingUtxoRef: { txHash: string; outputIndex: number };
    try {
      vestingUtxoRef = parseSeedInput(el<HTMLInputElement>("listVestingRefInput").value);
    } catch (err) {
      this.logKey("errors:txFailedDetail", {
        action: "ListRightNFT",
        reason: translateError(err),
      });
      return;
    }

    const priceNum = BigInt(el<HTMLInputElement>("listPriceNumInput").value.trim());
    const priceDen = BigInt(el<HTMLInputElement>("listPriceDenInput").value.trim());
    const nft = this.findOwnedRightUtxos().find((n) => n.policyId === rightPolicyId);
    if (!nft) {
      this.logKey("errors:missingRightNft", { policyId: rightPolicyId });
      return;
    }

    await this.signAndSubmit("ListRightNFT", async () => {
      const contract = this.getContract();
      const built = await contract.listRightNft({
        settingsPolicyId: resolved.settingsPolicyId!,
        nftUtxo: nft.utxo,
        rightPolicyId,
        priceNum,
        priceDen,
        vestingUtxoRef,
        sellerAddress: this.walletAddress,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleBuyListing(listingUtxo: UTxO): Promise<void> {
    if (!this.wallet || !this.provider || !this.activeSettingsUtxo) return;
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsPolicyId) return;

    await this.signAndSubmit("BuyListing", async () => {
      const contract = this.getContract();
      const built = await contract.buyListing({
        settingsPolicyId: resolved.settingsPolicyId!,
        settingsUtxo: this.activeSettingsUtxo!,
        listingUtxo,
        buyerAddress: this.walletAddress,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleCancelListing(listingUtxo: UTxO): Promise<void> {
    if (!this.wallet || !this.provider) return;
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsPolicyId) return;

    await this.signAndSubmit("CancelListing", async () => {
      const contract = this.getContract();
      const built = await contract.cancelListing({
        settingsPolicyId: resolved.settingsPolicyId!,
        listingUtxo,
        returnNftToAddress: this.walletAddress,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleClaim(
    row: VestingRow,
    holderNftUtxo: UTxO,
    rightPolicyId: string,
  ): Promise<void> {
    if (!this.wallet || !this.provider) return;
    await this.signAndSubmit("ClaimVesting", async () => {
      const contract = this.getContract();
      const built = await contract.claimVesting({
        vestingUtxo: row.utxo,
        rightPolicyId,
        holderNftUtxo,
        validFromMs: safeValidFromMs(row.datum.startTimeMs),
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleCancelVesting(vestingUtxo: UTxO): Promise<void> {
    if (!this.wallet || !this.provider) return;
    await this.signAndSubmit("CancelVesting", async () => {
      const contract = this.getContract();
      const built = await contract.cancelVesting({
        vestingUtxo,
        validFromMs: Date.now() - 15_000,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleDeploySettings(): Promise<void> {
    if (!this.wallet || !this.provider) return;
    const feeBps = Number(el<HTMLInputElement>("depFeeInput").value);
    const delayMs = Number(el<HTMLInputElement>("depDelayInput").value);
    const treasury =
      el<HTMLInputElement>("depTreasuryInput").value.trim() || this.walletAddress;

    await this.signAndSubmit("DeploySettings", async () => {
      const contract = this.getContract();
      const { built, seed, scripts } = await contract.deploySettings({
        feeBps,
        treasuryAddress: treasury,
        adminAddressOrCredential: this.walletAddress,
        updateDelayMs: delayMs,
      });
      await built.sign();
      await built.submit();
      el<HTMLInputElement>("settingsSeedInput").value = `${seed.txHash}#${seed.outputIndex}`;
      el<HTMLInputElement>("settingsPolicyInput").value = scripts.settingsPolicyId;
      return built.txHash;
    });
  }

  private async handleProposeSettings(): Promise<void> {
    if (!this.wallet || !this.provider || !this.activeSettingsUtxo || !this.activeSettingsDatum) {
      this.logKey("errors:missingWalletOrSettings");
      return;
    }
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsSeed) {
      this.logKey("errors:settingsSeedRequired");
      return;
    }
    const newFeeBps = Number(el<HTMLInputElement>("propFeeInput").value);
    const newDelayMs = Number(el<HTMLInputElement>("propDelayInput").value);
    const newTreasury = el<HTMLInputElement>("propTreasuryInput").value.trim();

    await this.signAndSubmit("ProposeSettingsUpdate", async () => {
      const contract = this.getContract();
      const built = await contract.proposeSettingsUpdate({
        settingsSeed: resolved.settingsSeed!,
        settingsUtxo: this.activeSettingsUtxo!,
        newFeeBps,
        newTreasuryAddress: newTreasury,
        newAdmin: this.activeSettingsDatum!.admin,
        newDelayMs,
        validUntilMs: Date.now() + 300_000,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleExecuteSettings(): Promise<void> {
    if (!this.wallet || !this.provider || !this.activeSettingsUtxo) return;
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsSeed) {
      this.logKey("errors:settingsSeedRequired");
      return;
    }
    await this.signAndSubmit("ExecuteSettingsUpdate", async () => {
      const contract = this.getContract();
      const built = await contract.executeSettingsUpdate({
        settingsSeed: resolved.settingsSeed!,
        settingsUtxo: this.activeSettingsUtxo!,
        validFromMs: Date.now() - 15_000,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }

  private async handleCancelSettings(): Promise<void> {
    if (!this.wallet || !this.provider || !this.activeSettingsUtxo) return;
    const resolved = this.getResolvedSettingsTarget();
    if (!resolved.settingsSeed) {
      this.logKey("errors:settingsSeedRequired");
      return;
    }
    await this.signAndSubmit("CancelSettingsUpdate", async () => {
      const contract = this.getContract();
      const built = await contract.cancelSettingsUpdate({
        settingsSeed: resolved.settingsSeed!,
        settingsUtxo: this.activeSettingsUtxo!,
      });
      await built.sign();
      await built.submit();
      return built.txHash;
    });
  }
}

const app = new VestMarketApp();
void app.init().catch((err) => {
  document.documentElement.classList.remove("vm-i18n-pending");
  console.error("Failed to initialize VestMarket UI:", err);
});
