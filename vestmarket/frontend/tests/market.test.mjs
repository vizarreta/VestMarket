import test from "node:test";
import assert from "node:assert/strict";
import { initial,describe,transact,relativePrice,tokenBalances,createPosition,portfolio } from "../src/market.js";

test("Bloqueo propio con inicio independiente, alerta y dos retiros",()=>{
  const s=initial(0), day=86400000;
  assert.throws(()=>createPosition(s,10001,5));
  assert.throws(()=>createPosition(s,500,0));
  createPosition(s,500,10,day);
  const row=s.rows.at(-1);
  assert.equal(s.balance,9500);
  assert.equal(describe(s,row,day).available,0);
  transact(s,row.id,"claim",null,6*day);
  assert.equal(s.balance,9750);
  assert.equal(portfolio(s,6*day).upcoming[0].id,row.id);
  transact(s,row.id,"claim",null,11*day);
  assert.equal(portfolio(s,11*day).upcoming.length,0);
  assert.equal(s.balance,10000);
});

test("El retorno considera solo compras y conserva los retiros",()=>{
  const s=initial(0);
  assert.equal(portfolio(s,0).returnPct,null);
  transact(s,0,"buy",null,0);
  transact(s,0,"claim",null,0);
  assert.equal(portfolio(s,0).cost,2125);
  assert.equal(portfolio(s,0).value,2500);
});

test("Distingue descuento, precio igual y prima",()=>{
  assert.equal(relativePrice(80,100),20);
  assert.equal(relativePrice(100,100),0);
  assert.equal(relativePrice(125,100),-25);
  assert.equal(relativePrice(0,0),0);
});

test("Agrupa tokens retirados incluso al completar dos posiciones",()=>{
  const s=initial(0);
  for(const id of [1,7]){
    transact(s,id,"buy",null,0);
    transact(s,id,"claim",null,180*86400000);
  }
  assert.deepEqual(tokenBalances(JSON.parse(JSON.stringify(s))),{MIN:27000});
  assert.equal(describe(s,s.rows[1],0).available,0);
});

test("Compra, retiro parcial y liquidación sin duplicar fondos",()=>{
  const s=initial(0);
  const run = action=>transact(s,0,action,null,0);
  assert.throws(()=>run("claim"));
  run("buy");
  assert.equal(s.balance,7875);
  assert.throws(()=>run("buy"));
  run("claim");
  assert.equal(s.balance,9375);
  assert.throws(()=>run("claim"));
  transact(s,0,"claim",null,48*86400000);
  assert.equal(s.balance,10375);
  assert.equal(describe(s,s.rows[0]).remaining,0);
  assert.throws(()=>transact(s,0,"sell",25));
});

test("Una oferta activa bloquea los retiros hasta la cancelación",()=>{
  const s=initial();
  assert.throws(()=>transact(s,8,"sell",-1));
  transact(s,8,"sell",800);
  assert.throws(()=>transact(s,8,"claim"));
  assert.throws(()=>transact(s,8,"buy"));
  transact(s,8,"cancel");
  transact(s,8,"claim");
  assert.equal(s.balance,10640);
});

test("Fondos insuficientes y retiro de tokens sin cambiar saldo ADA",()=>{
  const s=initial();
  s.balance=930;
  assert.throws(()=>transact(s,0,"buy"));
  transact(s,1,"buy");
  transact(s,1,"claim");
  assert.equal(s.balance,0);
  assert.equal(s.rows[1].claimed,4500);
});
import { matchesFilters, releaseSummary, estimateReturn } from "../src/market.js";

test("Dashboard excludes sales from withdrawals and orders releases",()=>{
  const s=initial(0);
  createPosition(s,500,10,0);
  const result=releaseSummary(s,0);
  assert.equal(result.schedule[0].end,864000000);
  assert.equal(result.total,1500);
  assert.equal(result.totals.liquid,640);
  transact(s,8,"claim",null,0);
  transact(s,8,"sell",300,0);
  assert.deepEqual(releaseSummary(s,0).totals,{liquid:0,pending:500,listed:360});
});

test("Scenarios model gains and losses without repricing ADA",()=>{
  const row={spot:100,price:80,symbol:"MIN"};
  assert.equal(estimateReturn(row).returnPct,25);
  assert.equal(estimateReturn(row,-50).difference,-30);
  assert.equal(estimateReturn({...row,symbol:"ADA"},50).value,100);
});

test("Los filtros combinados incluyen los límites y excluyen ofertas propias del presupuesto",()=>{
  const filters=new Set(["budget","deal","soon"]);
  const row={price:100,days:60,discount:15,owned:false};
  assert.equal(matchesFilters(row,100,filters),true);
  for(const change of [{price:101},{days:61},{discount:14},{owned:true}])
    assert.equal(matchesFilters({...row,...change},100,filters),false);
  assert.equal(matchesFilters({...row,owned:true},0,new Set()),true);
});
