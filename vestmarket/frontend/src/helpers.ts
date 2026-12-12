export function matchesDeployment(network: string, deployment?: {
  network: string;
  dryRun: boolean;
} | null): boolean {
  return deployment?.network === network && deployment.dryRun === false;
}

export type ListingMetrics = {
  spotValueLovelace: number;
  askPriceLovelace: number;
  discountPct: number;
  impliedReturnPct: number;
  annualizedAprPct: number | null;
};

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const BPS_DENOMINATOR = 10_000n;

export function ceilDiv(num: bigint, den: bigint): bigint {
  if (num <= 0n || den <= 0n) {
    throw new Error("Price numerator and denominator must be positive");
  }
  return (num + den - 1n) / den;
}

export function computeProtocolFee(priceLovelace: bigint, feeBps: number): bigint {
  if (priceLovelace <= 0n) throw new Error("Price must be positive");
  return (priceLovelace * BigInt(feeBps)) / BPS_DENOMINATOR;
}

export function computeListingMetrics(params: {
  remainingLocked: bigint;
  askPriceLovelace: bigint;
  spotPricePerUnitLovelace: number;
  nowMs: number;
  endTimeMs: number;
}): ListingMetrics {
  const spotValueLovelace =
    Number(params.remainingLocked) * params.spotPricePerUnitLovelace;
  const askPriceLovelace = Number(params.askPriceLovelace);
  const discountPct =
    spotValueLovelace > 0
      ? ((spotValueLovelace - askPriceLovelace) / spotValueLovelace) * 100
      : 0;
  const impliedReturnPct =
    askPriceLovelace > 0
      ? ((spotValueLovelace - askPriceLovelace) / askPriceLovelace) * 100
      : 0;
  const remainingMs = params.endTimeMs - params.nowMs;
  const annualizedAprPct =
    remainingMs > 0 ? impliedReturnPct * (YEAR_MS / remainingMs) : null;
  return {
    spotValueLovelace,
    askPriceLovelace,
    discountPct,
    impliedReturnPct,
    annualizedAprPct,
  };
}

export function formatAda(lovelace: bigint, decimals = 2): string {
  const sign = lovelace < 0n ? "-" : "";
  const abs = lovelace < 0n ? -lovelace : lovelace;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0").slice(0, decimals);
  return decimals > 0 ? `${sign}${whole.toLocaleString("en-US")}.${frac} ADA` : `${sign}${whole} ADA`;
}

export function adaInputToLovelace(adaStr: string): bigint {
  const cleaned = adaStr.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) {
    throw new Error("Enter a positive ADA amount with up to 6 decimal places.");
  }
  const [whole, frac = ""] = cleaned.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
}

export function hexToAscii(hex: string): string {
  if (!hex) return "ADA";
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.slice(i, i + 2), 16));
  }
  const decoded = bytes
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : ""))
    .join("");
  return decoded || hex;
}

export function shortHex(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function parseSeedInput(raw: string): { txHash: string; outputIndex: number } {
  const trimmed = raw.trim();
  const match = /^([0-9a-fA-F]{64})#(\d+)$/.exec(trimmed);
  if (!match) {
    throw new Error("Seed must be formatted as <64-hex txHash>#<outputIndex>");
  }
  return {
    txHash: match[1]!.toLowerCase(),
    outputIndex: Number(match[2]!),
  };
}

export function formatRelativeDuration(ms: number): string {
  if (ms <= 0) return "now";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function safeValidFromMs(startTimeMs: number, nowMs = Date.now()): number {
  const skewed = nowMs - 15_000;
  if (nowMs <= startTimeMs) return nowMs;
  return skewed > startTimeMs ? skewed : startTimeMs + 1_000;
}

export function evaluateOtcOffer(params: {
  priceNum: bigint;
  priceDen: bigint;
  feeBps: number;
  remainingLocked: bigint;
  isAda: boolean;
  spotPricePerUnitLovelace: number;
  nowMs: number;
  endTimeMs: number;
}): {
  askPriceLovelace: bigint;
  protocolFeeLovelace: bigint;
  sellerNetLovelace: bigint;
  metrics: ListingMetrics;
} {
  const askPriceLovelace = ceilDiv(params.priceNum, params.priceDen);
  const protocolFeeLovelace = computeProtocolFee(askPriceLovelace, params.feeBps);
  const sellerNetLovelace = askPriceLovelace - protocolFeeLovelace;
  const spotPerUnit = params.isAda ? 1 : params.spotPricePerUnitLovelace;
  const metrics = computeListingMetrics({
    remainingLocked: params.remainingLocked,
    askPriceLovelace,
    spotPricePerUnitLovelace: spotPerUnit,
    nowMs: params.nowMs,
    endTimeMs: params.endTimeMs,
  });
  return {
    askPriceLovelace,
    protocolFeeLovelace,
    sellerNetLovelace,
    metrics,
  };
}
