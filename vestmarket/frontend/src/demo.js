import {initial,describe,transact,offers,tokenBalances,relativePrice,createPosition,portfolio} from "./market.js";

const $ = s => document.querySelector(s);
function setTheme(dark) {
  document.documentElement.classList.toggle("dark",dark);
  $("#theme").setAttribute("aria-pressed",String(dark));
  $("#theme").textContent=dark?"☀ Modo claro":"☾ Modo oscuro";
}
const themeKey="vestmarket.theme";
let preferred;
try { preferred=localStorage.getItem(themeKey); } catch {}
setTheme(preferred ? preferred==="dark" : matchMedia("(prefers-color-scheme: dark)").matches);
$("#theme").onclick=()=>{
  const dark=!document.documentElement.classList.contains("dark");
  setTheme(dark);
  try { localStorage.setItem(themeKey,dark?"dark":"light"); } catch {}
};
const key = "vestmarket.demo.v1";
const fmt = n => n.toLocaleString("es-PE",{maximumFractionDigits:2});
const percent = n => fmt(n)+" %";
const dialog = $("dialog"), search = $("input"), sort = $("select");
let page = "market", favorites = false, state;
try { state = JSON.parse(localStorage.getItem(key)); } catch {}
const firstVisit = state == null;
state ??= initial();
const variation = n => n === 0 ? "Al valor simulado" :
  percent(Math.abs(n)) + (n < 0 ? " de prima" : " de descuento");

const paths = {
  star:"M12 2l3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1Z",
  wallet:"M20 9V6H5a2 2 0 0 1 0-4h12v4M3 4v15q0 2 2 2h15v-6M22 10h-6a2.5 2.5 0 0 0 0 5h6Z",
  clock:"M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  arrow:"M4 12h16m-6-6 6 6-6 6",
  search:"M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
};
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
}
$("header a").insertAdjacentHTML("afterbegin",icon("wallet"));
$("label").insertAdjacentHTML("afterbegin",icon("search"));
$("#stars").insertAdjacentHTML("afterbegin",icon("star"));

// Layer two families of smooth curves to form the banner.
const series = (n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join("");
$("#hero svg").innerHTML = series(74,i=>`
  <path d="M320 ${240+i} C540 ${240-i*4} 630 ${-110+i*6} 805 ${121+i*1.7} S1030 ${-60+i*3} 1170 ${-50+i*2}" />
  <path d="M450 ${270+i} C670 ${-60+i*4} 755 ${330-i*2} 896 ${112-i*1.9} S1030 ${-10+i*2} 1150 ${180-i*2}" />`);

function token({id,symbol,name}) {
  const dots = series(3,j=>series(6,i=>`<circle transform="rotate(${60*i+30*j} 20 20)" cx="20" cy="${14-j*5}" r="${2.3-j*.55}"/>`));
  const index=offers.findIndex(([ticker])=>ticker===symbol);
  const mark = [
    dots,
    '<path d="M6 9l8 4q6-2 12 0l8-4-2 14q-12 15-24 0Z"/><path fill="#284fcc" d="M11 19l7 2-2 3zm18 0-7 2 2 3z"/>',
    '<path fill="#96fc64" stroke="#123e34" stroke-width="1.6" d="M8 33q-2-8 10-14Q7 6 23 6q12 0 10 10l-9 2q7 7-4 11l-1 4Z"/><circle fill="#153331" cx="23" cy="11" r="2"/>'
  ][index] || `<text x="20" y="28" text-anchor="middle" font-size="23" font-weight="800">${symbol[0]}</text>`;
  return `<div class="token"><svg viewBox="0 0 40 40" style="background:${["#1849e1","#4974ef","#24b787","#00adb2","#162844","#6046de"][id%6]}">${mark}</svg><div><b>${symbol}</b><small>${name} · #${101+id}</small></div></div>`;
}
function card(r) {
  const saved = state.stars.includes(r.id);
  return `<article>
    <div>${token(r)}${r.price?`<em class="${r.discount<=0?"premium":""}">${variation(r.discount)}</em>`:""}
    <button class="favorite" data-star="${r.id}" aria-label="Favorita ${r.symbol} ${101+r.id}" aria-pressed="${saved}">${icon("star")}</button></div>
    <div class="amounts"><div><small>En vesting</small><b>${fmt(r.remaining)} ${r.symbol}</b></div>
    <div><small>${r.price?"Precio":"Disponible"}</small><b>${r.price?fmt(r.price)+" ADA":fmt(r.available)+" "+r.symbol}</b></div></div>
    <div class="progress"><span>${r.progress}% liberado</span><span>${icon("clock")} ${r.days} días restantes</span></div>
    <progress max="100" value="${r.progress}"></progress>
    <button class="detail" data-id="${r.id}">${r.owned?(r.price?"Gestionar oferta":"Gestionar posición"):"Ver oferta"} ${icon("arrow")}</button>
  </article>`;
}
function renderPortfolio() {
  const panel=$("#portfolio");
  panel.hidden=page!=="mine";
  if(panel.hidden) return;
  const {cost,value,returnPct,upcoming}=portfolio(state);
  panel.innerHTML=`<div><b>Compras simuladas</b>
    <p>${cost ? "Costo "+fmt(cost)+" ADA · Valor total "+fmt(value)+" ADA · Retorno teórico "+percent(returnPct)
      : "Compra en el mercado para ver el retorno teórico."}</p>
    <small>Incluye lo retirado. Usa precios ficticios fijos y excluye los bloqueos propios.</small>
    ${upcoming.map(r=>`<p role="status">#${101+r.id} · ${r.symbol} · ${r.days?"Liberación total en "+r.days+" día(s)":"Liberación completa"}${r.price?" · En venta":""}</p>`).join("")}
    </div><button class="primary" id="create">+ Crear posición</button>`;
  $("#create").onclick=()=>openModal(`<h2>Crear posición</h2>
    <p>Bloquea parte de tus ${fmt(state.balance)} ADA de prueba. Se liberarán de forma lineal desde hoy.</p>
    <label>Monto en ADA<input name="amount" type="number" min="1" max="${state.balance}" required></label>
    <label>Plazo en días<input name="days" type="number" min="1" max="3650" value="30" required></label>
    <button class="primary" ${state.balance?"":"disabled"}>Simular bloqueo</button>`,
    data=>createPosition(state,Number(data.get("amount")),Number(data.get("days"))));
}
function render() {
  renderPortfolio();
  const rows = state.rows.map(r=>describe(state,r)).filter(r=>r.remaining);
  const listed = rows.filter(r=>r.price);
  const discounted = listed.filter(r=>r.discount>0);
  const mine = rows.filter(r=>r.owned);
  const market = page==="market";
  document.querySelectorAll("nav button").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  $("h1").textContent = {market:"Mercado de vesting",mine:"Mis posiciones",history:"Actividad"}[page];
  $("#hero p").textContent = {market:"Compra y vende derechos sobre activos bloqueados en Cardano.",mine:"Retira activos liberados o publica tus derechos en el mercado.",history:"Consulta tus operaciones simuladas en este navegador."}[page];
  const stats = market ? [
    ["Ofertas activas",listed.length],
    ["Valor en venta",fmt(listed.reduce((a,r)=>a+r.price,0))+" ADA"],
    ["Descuento medio",discounted.length?percent(discounted.reduce((a,r)=>a+r.discount,0)/discounted.length):"—"]
  ] : [["Saldo demo",fmt(state.balance)+" ADA"],["Posiciones",mine.length],["En venta",mine.filter(r=>r.price).length]];
  $("#stats").innerHTML = stats.map(([label,value])=>`<div><small>${label}</small><b>${value}</b></div>`).join("");
  $("#tools").hidden = !market;
  const tokens = Object.entries(tokenBalances(state));
  $("#balances").hidden = page!=="mine" || !tokens.length;
  $("#balances").innerHTML = "<strong>Tokens retirados</strong>" +
    tokens.map(([symbol,qty])=>`<span>${fmt(qty)} ${symbol}</span>`).join("");
  $("#all").classList.toggle("selected",!favorites);
  $("#stars").classList.toggle("selected",favorites);
  let visible = mine;
  if (market) {
    visible = listed.filter(r=>(!favorites || state.stars.includes(r.id)) &&
      (r.symbol+" "+r.name+" #"+(101+r.id)).toLowerCase().includes(search.value.trim().toLowerCase()));
    if (sort.value!=="default") visible.sort((a,b)=>sort.value==="discount"?b.discount-a.discount:a[sort.value]-b[sort.value]);
  }
  const history = page==="history";
  $("#results").classList.toggle("history",history);
  const content = history ? state.history.map(h=>`
    <article>${token(describe(state,state.rows[h.id]))}<b></b><time>${new Date(h.now).toLocaleString("es-PE")}</time></article>`).join("") : visible.map(card).join("");
  $("#results").innerHTML = content || `<article class="empty">${history?"Aún no hay operaciones.":market?"No hay ofertas que coincidan.":"No tienes posiciones activas."}<button id="reset">Ver mercado</button></article>`;
  if (history) document.querySelectorAll("article > b").forEach((b,i)=>b.textContent=state.history[i].detail);
}
function save(message="") {
  $("#notice").textContent=message;
  try {localStorage.setItem(key,JSON.stringify(state));}
  catch { $("footer").textContent = "No se pudo guardar la simulación en este navegador."; }
  render();
}
function openModal(html,submit) {
  $("form section").innerHTML = html+'<p role="alert"></p>';
  $("form").onsubmit = e=>{
    e.preventDefault();
    try {submit(new FormData(e.target));dialog.close();save(state.history[0]?.detail ?? "Simulación reiniciada");}
    catch(error){$("[role=alert]").textContent = error.message;}
  };
  dialog.showModal();
}
function details(id) {
  const r = describe(state,state.rows[id]);
  const action = !r.owned?"buy":r.price?"cancel":"sell";
  const field = (k,v)=>`<p class="line">${k}<b>${v}</b></p>`;
  openModal(`${token(r)}<h2>${r.owned?"Tu posición":"Detalle de la oferta"}</h2>
    ${field("En vesting",fmt(r.remaining)+" "+r.symbol)}
    ${field("Disponible hoy",fmt(r.available)+" "+r.symbol)}
    <figure><figcaption>Liberación acumulada · ${fmt(r.released)} de ${fmt(r.total)} ${r.symbol}</figcaption>
    <svg viewBox="0 0 300 70" role="img" aria-label="${r.progress}% liberado">
      <path d="M4 65L296 5" stroke="currentColor" stroke-dasharray="4 4"/>
      <path d="M4 65l${2.92*r.progress} -${0.6*r.progress}" stroke="var(--purple)" stroke-width="3"/>
      <circle cx="${4+2.92*r.progress}" cy="${65-0.6*r.progress}" r="4" fill="var(--purple)"/>
    </svg>
    <small class="line">Inicio ${new Date(r.from).toLocaleDateString("es-PE")}<span>Fin ${new Date(r.end).toLocaleDateString("es-PE")}</span></small></figure>
    ${field("Valor simulado",fmt(r.spot)+" ADA")}
    ${r.price?field("Precio",fmt(r.price)+" ADA")+field("Comparación",variation(r.discount)):""}
    ${field("Saldo demo",fmt(state.balance)+" ADA")}
    ${action==="buy"?field(state.balance<r.price?"Saldo insuficiente · faltan":"Saldo tras la compra",fmt(Math.abs(state.balance-r.price))+" ADA"):""}
    <p>Simulación local sin comisiones ni fondos reales.</p>
    ${action==="sell"?`<button type="button" id="claim" ${r.available?"":"disabled"}>Retirar disponible</button>
      <label>Precio en ADA<input name="price" type="number" min="1" step="1" required></label>
      <output>Ingresa un precio para compararlo con el valor simulado.</output>`:""}
    <button class="primary" ${action==="buy" && state.balance<r.price?"disabled":""}>${ {buy:"Simular compra",cancel:"Retirar oferta",sell:"Publicar oferta"}[action]}</button>`,
    data=>{transact(state,id,action,Number(data.get("price")));page="mine";});
  const price = $('input[name="price"]');
  if (price) price.oninput=()=>{
    $("output").textContent=price.validity.valid
      ? variation(relativePrice(price.valueAsNumber,r.spot))
      : "Escribe un número entero de ADA mayor que cero.";
  };
  if ($("#claim")) $("#claim").onclick=()=>{
    transact(state,id,"claim"); dialog.close(); save(state.history[0].detail);
  };
}
$("#close").onclick=()=>dialog.close();
$("#demo").onclick=()=>openModal(`<h2>Modo demo</h2><p>Dispones de ${fmt(state.balance)} ADA ficticios. Las compras, los retiros y las publicaciones solo se guardan en este navegador. Las ofertas propias permanecen publicadas hasta que las retires.</p>
<p>Reiniciar borra las operaciones y los favoritos de prueba.</p><button class="primary">Reiniciar simulación</button>`,()=>{ state=initial();page="market";favorites=false;search.value=""; });
document.addEventListener("click",e=>{
  const b=e.target.closest("button");
  if (!b || b.id==="claim") return;
  $("#notice").textContent="";
  if (b.dataset.page || b.id==="reset") {
    page=b.dataset.page || "market";favorites=false;search.value="";
  } else if (b.id==="all" || b.id==="stars") favorites=b.id==="stars";
  else if (b.dataset.star) {
    const id=Number(b.dataset.star);
    state.stars=state.stars.includes(id)?state.stars.filter(x=>x!==id):[...state.stars,id];
    return save();
  } else if (b.dataset.id) return details(Number(b.dataset.id));
  else return;
  render();
});
search.oninput=sort.onchange=render;
if (firstVisit) save();
else render();
