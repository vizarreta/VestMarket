const day = 86400000;
// Symbol, name, quantity, simulated ADA value, asking price, elapsed and remaining days.
export const offers = [
  ["ADA","Cardano",2500,2500,2125,72,48],
  ["MIN","Minswap",18000,1200,930,45,135],
  ["SNEK","Snek",850000,3400,3060,90,30],
  ["IAG","Iagon",6000,1800,1476,30,60],
  ["WMTX","World Mobile",4500,2250,1980,84,36],
  ["INDY","Indigo",1200,3600,2700,36,144],
  ["ADA","Cardano",5000,5000,4100,50,100],
  ["MIN","Minswap",9000,600,522,60,40],
  ["ADA","Cardano",1000,1000,0,64,36],
];

function codedError(code, fallbackMessage) {
  const err = new Error(fallbackMessage);
  err.code = code;
  return err;
}

const VALID_HISTORY_TYPES = new Set(["lock", "purchase", "claim", "list", "cancel", "legacy"]);

export function normalizeHistoryEntry(entry, rows = []) {
  if (!entry || typeof entry !== "object") return null;
  const ts = Number.isFinite(entry.timestamp) ? entry.timestamp : (Number.isFinite(entry.now) ? entry.now : Date.now());
  const id = Number.isInteger(entry.id) ? entry.id : 0;
  const positionId = Number.isInteger(entry.positionId) ? entry.positionId : 101 + id;

  if (typeof entry.type === "string" && VALID_HISTORY_TYPES.has(entry.type)) {
    return {
      ...entry,
      id,
      positionId,
      timestamp: ts,
      now: ts,
    };
  }

  const raw = typeof entry.detail === "string" ? entry.detail.trim() : "";
  if (!raw) {
    return { id, positionId, type: "legacy", rawDetail: "", timestamp: ts, now: ts };
  }

  const lockMatch = /^Bloqueo\s*·\s*(\d+(?:\.\d+)?)\s+([A-Za-z0-9_]+)\s*·\s*(\d+)\s*d[ií]as?$/i.exec(raw);
  if (lockMatch) {
    return {
      id,
      positionId,
      type: "lock",
      asset: lockMatch[2],
      amount: lockMatch[1],
      days: Number(lockMatch[3]),
      timestamp: ts,
      now: ts,
    };
  }

  const buyMatch = /^Compra\s*·\s*(\d+(?:\.\d+)?)\s+([A-Za-z0-9_]+)$/i.exec(raw);
  if (buyMatch) {
    return {
      id,
      positionId,
      type: "purchase",
      asset: buyMatch[2],
      amount: buyMatch[1],
      timestamp: ts,
      now: ts,
    };
  }

  const claimMatch = /^Retiro\s*·\s*(\d+(?:\.\d+)?)\s+([A-Za-z0-9_]+)$/i.exec(raw);
  if (claimMatch) {
    return {
      id,
      positionId,
      type: "claim",
      asset: claimMatch[2],
      amount: claimMatch[1],
      timestamp: ts,
      now: ts,
    };
  }

  const listMatch = /^Publicaci[oó]n\s*·\s*(\d+(?:\.\d+)?)\s+([A-Za-z0-9_]+)$/i.exec(raw);
  if (listMatch) {
    return {
      id,
      positionId,
      type: "list",
      asset: listMatch[2],
      amount: listMatch[1],
      timestamp: ts,
      now: ts,
    };
  }

  if (/^Oferta retirada$/i.test(raw)) {
    const fallbackAsset = offers[id]?.[0] ?? (rows[id] ? "ADA" : "ADA");
    return {
      id,
      positionId,
      type: "cancel",
      asset: fallbackAsset,
      timestamp: ts,
      now: ts,
    };
  }

  return {
    id,
    positionId,
    type: "legacy",
    rawDetail: raw,
    timestamp: ts,
    now: ts,
  };
}

export function migrateState(rawState) {
  if (!rawState || typeof rawState !== "object") return null;
  const rows = Array.isArray(rawState.rows) ? rawState.rows : [];
  const rawHistory = Array.isArray(rawState.history) ? rawState.history : [];
  const history = rawHistory
    .map((entry) => normalizeHistoryEntry(entry, rows))
    .filter(Boolean);
  return {
    start: Number.isFinite(rawState.start) ? rawState.start : Date.now(),
    balance: Number.isFinite(rawState.balance) ? rawState.balance : 10000,
    stars: Array.isArray(rawState.stars) ? rawState.stars : [],
    rows,
    history,
  };
}

export function formatHistoryEntryText(entry, service) {
  const normalized = normalizeHistoryEntry(entry);
  if (!normalized) return "";
  const formattedAmt = normalized.amount !== undefined
    ? service.formatTokenAmount(normalized.amount, { decimals: 0 })
    : "";

  switch (normalized.type) {
    case "purchase":
      return service.t("activity:purchaseEntry", {
        amount: formattedAmt,
        asset: normalized.asset || "ADA",
      });
    case "claim":
      return service.t("activity:claimEntry", {
        amount: formattedAmt,
        asset: normalized.asset || "ADA",
      });
    case "list":
      return service.t("activity:listEntry", {
        amount: formattedAmt,
        asset: normalized.asset || "ADA",
      });
    case "cancel":
      return service.t("activity:cancelEntry", {
        asset: normalized.asset || "ADA",
      });
    case "lock":
      return service.t("activity:lockEntry", {
        amount: formattedAmt,
        asset: normalized.asset || "ADA",
        count: Number(normalized.days ?? 0),
      });
    case "legacy":
    default:
      return service.t("activity:legacyFallback", {
        rawDetail: normalized.rawDetail ?? "",
      });
  }
}

export function initial(now = Date.now()) {
  return { start: now, balance: 10000, stars: [], history: [],
    rows: offers.map((o,id) => ({id, owned: !o[4], price:o[4], claimed:0})) };
}

export function createPosition(state,amount,days,now=Date.now()) {
  if (!Number.isSafeInteger(amount) || amount<1 || amount>state.balance)
    throw codedError("INVALID_AMOUNT_OR_EXCEEDS_BALANCE", "El monto debe ser positivo y no superar el saldo.");
  if (!Number.isSafeInteger(days) || days<1 || days>3650)
    throw codedError("INVALID_DAYS_RANGE", "Elige entre 1 y 3650 días.");
  const id=state.rows.length;
  state.rows.push({id,owned:true,price:0,claimed:0,amount,days,start:now});
  state.balance-=amount;
  state.history.unshift({
    id,
    positionId: 101 + id,
    type: "lock",
    asset: "ADA",
    amount: String(amount),
    days,
    timestamp: now,
    now,
  });
}

export function portfolio(state,now=Date.now()) {
  let cost=0, value=0;
  const upcoming=[];
  for(const row of state.rows) {
    if(!row.owned) continue;
    const r=describe(state,row,now);
    if(r.remaining && r.days<=7) upcoming.push(r);
    if(offers[row.id]?.[4]) {
      cost+=offers[row.id][4];
      value+=offers[row.id][3];
    }
  }
  return {cost,value,returnPct:cost?100*(value-cost)/cost:null,upcoming};
}

export function releaseSummary(state, now = Date.now()) {
  const schedule = state.rows.filter(row => row.owned)
    .map(row => describe(state,row,now))
    .filter(row => row.remaining > 0)
    .sort((a,b) => a.end-b.end);
  const totals = { liquid:0, pending:0, listed:0 };
  for (const r of schedule) {
    if (r.price) totals.listed += r.spot;
    else {
      const unlocked = r.available * r.spot / r.remaining;
      totals.liquid += unlocked;
      totals.pending += r.spot - unlocked;
    }
  }
  return {schedule, totals, total:totals.liquid+totals.pending+totals.listed};
}

export function estimateReturn(row, changePct=0) {
  const value = row.spot * (row.symbol === "ADA" ? 1 : 1 + changePct/100);
  const difference = value - row.price;
  return {value, difference, returnPct:100*difference/row.price};
}

export function tokenBalances(state) {
  const balances = {};
  for (const row of state.rows) {
    const symbol = offers[row.id]?.[0] ?? "ADA";
    if (symbol !== "ADA" && row.claimed) {
      balances[symbol] = (balances[symbol] ?? 0) + row.claimed;
    }
  }
  return balances;
}

export function relativePrice(price,spot) {
  return spot && price ? 100*(spot-price)/spot : 0;
}

export function describe(state, row, now = Date.now()) {
  const [symbol,name,total,value,,elapsed,left] = offers[row.id] ??
    ["ADA","Cardano",row.amount,row.amount,0,0,row.days];
  const start=row.start ?? state.start;
  const age = Math.max(0,now-start)/day;
  const fraction = Math.min(1,(elapsed+age)/(elapsed+left));
  const released = Math.floor(total*fraction);
  const available = Math.max(0,released-row.claimed);
  const remaining = total-row.claimed;
  const spot = value*remaining/total;
  return {...row,symbol,name,remaining,available,spot,total,released,
    from:start-elapsed*day,end:start+left*day,
    days: Math.max(0,Math.ceil(left-age)), progress:Math.floor(fraction*100),
    discount: relativePrice(row.price,spot)};
}

export function transact(state,id,action,price,now = Date.now()) {
  const row = state.rows.find(r=>r.id===id);
  if (!row) throw codedError("POSITION_NOT_FOUND", "Posición inexistente");
  const {available,symbol,remaining} = describe(state,row,now);
  let entry;
  if (action==="buy" && !row.owned && row.price>0) {
    if (state.balance<row.price) throw codedError("INSUFFICIENT_DEMO_BALANCE", "Saldo de prueba insuficiente");
    entry = {
      id,
      positionId: 101 + id,
      type: "purchase",
      asset: "ADA",
      amount: String(row.price),
      timestamp: now,
      now,
    };
    state.balance -= row.price;
    row.owned = true;
    row.price = 0;
  } else if (action==="claim" && row.owned && !row.price && available>0) {
    row.claimed += available;
    if (symbol==="ADA") state.balance += available;
    entry = {
      id,
      positionId: 101 + id,
      type: "claim",
      asset: symbol,
      amount: String(available),
      timestamp: now,
      now,
    };
  } else if (action==="sell" && row.owned && !row.price && remaining &&
             Number.isSafeInteger(price) && price>0) {
    row.price = price;
    entry = {
      id,
      positionId: 101 + id,
      type: "list",
      asset: "ADA",
      amount: String(price),
      timestamp: now,
      now,
    };
  } else if (action==="cancel" && row.owned && row.price) {
    row.price = 0;
    entry = {
      id,
      positionId: 101 + id,
      type: "cancel",
      asset: symbol,
      timestamp: now,
      now,
    };
  } else throw codedError("OPERATION_UNAVAILABLE", "Operación no disponible");
  state.history.unshift(entry);
}
export function matchesFilters(row, balance, filters) {
  return (!filters.has("budget") || (!row.owned && row.price <= balance)) &&
    (!filters.has("soon") || row.days <= 60) &&
    (!filters.has("deal") || row.discount >= 15);
}
