export type SupportedLanguage = "es" | "en" | "pt-BR";

export interface LanguageMeta {
  code: SupportedLanguage;
  shortLabel: string;
  label: string;
  nativeName: string;
  regionalLocale: string;
  decimalSeparator: string;
  groupSeparator: string;
}

export const DEFAULT_LANGUAGE: SupportedLanguage;
export const FALLBACK_LANGUAGE: SupportedLanguage;
export const STORAGE_KEY: string;
export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[];
export const NAMESPACES: readonly string[];
export const LANGUAGE_META: Readonly<Record<SupportedLanguage, LanguageMeta>>;
export const REGIONAL_LOCALES: Readonly<Record<SupportedLanguage, string>>;
export const defaultI18n: unknown;

export function initI18n(options?: {
  lng?: string;
  titleKey?: string;
  storage?: Storage | null;
  navigatorObj?: Navigator | null;
}): SupportedLanguage;

export function getLanguage(): SupportedLanguage;
export function getActiveLanguage(): SupportedLanguage;
export function getRegionalLocale(lng?: string): string;
export function getLanguageMeta(lng?: string): LanguageMeta;
export function setLanguage(lng: string, options?: { persist?: boolean }): SupportedLanguage;
export function changeLanguage(lng: string, options?: { persist?: boolean }): SupportedLanguage;
export function t(key: string, vars?: Record<string, string | number>): string;
export function onLanguageChange(cb: (language: SupportedLanguage) => void): () => void;
export function applyDomTranslations(root?: Document | Element | null): void;
export function setDocumentTitleKey(titleKey: string): void;
export function translateError(err: unknown): string;

export function formatNumber(
  value: number | bigint,
  options?: { language?: string; minimumFractionDigits?: number; maximumFractionDigits?: number },
): string;

export function formatADA(
  amount: bigint | number,
  options?: {
    language?: string;
    fromUnit?: "lovelace" | "ada";
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  },
): string;

export function formatTokenAmount(
  amount: bigint | number | string,
  options?: {
    language?: string;
    decimals?: number;
    symbol?: string;
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  },
): string;

export function formatPercentage(
  percentValue: number,
  options?: { language?: string; minimumFractionDigits?: number; maximumFractionDigits?: number },
): string;

export function formatDate(
  input: Date | number,
  options?: { language?: string; timeZone?: string; dateStyle?: "short" | "medium" | "long" | "full" },
): string;

export function formatDateTime(
  input: Date | number,
  options?: {
    language?: string;
    timeZone?: string;
    dateStyle?: "short" | "medium" | "long" | "full";
    timeStyle?: "short" | "medium" | "long" | "full";
    includeTimeZoneName?: boolean;
  },
): string;

export function formatDuration(ms: number, options?: { language?: string }): string;
export function formatRelativeTime(
  targetMs: number,
  options?: { language?: string; nowMs?: number },
): string;
export function parseRegionalAdaToLovelace(raw: string, language?: string): bigint;
export function parseRegionalDecimalToScaledBigInt(
  raw: string,
  options?: { language?: string; decimals?: number; allowZero?: boolean },
): bigint;

export function mountLanguageSelector(
  container: Element | null,
  options?: { i18n?: unknown },
): { destroy: () => void; refresh: () => void; open: () => void; close: () => void } | null;
