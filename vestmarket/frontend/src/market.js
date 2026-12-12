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

export function initial(now = Date.now()) {
  return { start: now, balance: 10000, stars: [], history: [],
    rows: offers.map((o,id) => ({id, owned: !o[4], price:o[4], claimed:0})) };
}

export function tokenBalances(state) {
  const balances = {};
  for (const row of state.rows) {
    const [symbol] = offers[row.id];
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
  const [symbol,name,total,value,,elapsed,left] = offers[row.id];
  const age = Math.max(0,now-state.start)/day;
  const fraction = Math.min(1,(elapsed+age)/(elapsed+left));
  const available = Math.max(0,Math.floor(total*fraction)-row.claimed);
  const remaining = total-row.claimed;
  const spot = value*remaining/total;
  return {...row,symbol,name,remaining,available,spot,
    days: Math.max(0,Math.ceil(left-age)), progress:Math.floor(fraction*100),
    discount: relativePrice(row.price,spot)};
}

export function transact(state,id,action,price,now = Date.now()) {
  const row = state.rows.find(r=>r.id===id);
  if (!row) throw Error("Posición inexistente");
  const {available,symbol,remaining} = describe(state,row,now);
  let detail;
  if (action==="buy" && !row.owned && row.price>0) {
    if (state.balance<row.price) throw Error("Saldo de prueba insuficiente");
    detail = "Compra · "+row.price+" ADA";
    state.balance -= row.price;
    row.owned = true;
    row.price = 0;
  } else if (action==="claim" && row.owned && !row.price && available>0) {
    row.claimed += available;
    if (symbol==="ADA") state.balance += available;
    detail = "Retiro · "+available+" "+symbol;
  } else if (action==="sell" && row.owned && !row.price && remaining &&
             Number.isSafeInteger(price) && price>0) {
    row.price = price;
    detail = "Publicación · "+price+" ADA";
  } else if (action==="cancel" && row.owned && row.price) {
    row.price = 0;
    detail = "Oferta retirada";
  } else throw Error("Operación no disponible");
  state.history.unshift({id,detail,now});
}
