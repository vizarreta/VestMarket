import test from "node:test";
import assert from "node:assert/strict";
import { initial,describe,transact,relativePrice,tokenBalances } from "../src/market.js";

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
