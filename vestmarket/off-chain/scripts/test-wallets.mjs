// Run locally. Never display or export recovery phrases.
import { readFileSync, writeFileSync } from "node:fs";
import { MeshWallet } from "@meshsdk/core";
import { parse } from "dotenv";

const path = new URL("../.env.local", import.meta.url);
const source = readFileSync(path,"utf8");
const config = parse(source);
let next = source;
const addresses = [];
for (const name of ["MNEMONIC","MNEMONIC_BUYER"]) {
  const blank = new RegExp("^"+name+"=[ \\t]*$","m");
  if (!config[name] && !blank.test(source)) throw Error("Expected a blank "+name+"= line.");
  const words = config[name] ? config[name].trim().split(/\s+/) : MeshWallet.brew();
  const wallet = new MeshWallet({ networkId:0, key:{type:"mnemonic",words} });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if (!address.startsWith("addr_test1") || addresses.includes(address)) throw Error("Check test wallets.");
  addresses.push(address);
  if (!config[name]) next = next.replace(blank,name+"="+words.join(" "));
}
if (next !== source) writeFileSync(path,next,{mode:0o600});
console.log("Preprod A (seller):",addresses[0]);
console.log("Preprod B (buyer): ",addresses[1]);
