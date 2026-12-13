import {readFileSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const root = new URL("../../",import.meta.url);
const load = path => JSON.parse(readFileSync(new URL(path,root),"utf8"));
const m = load("blueprint/deployments.preprod.json");
if (m.network !== "preprod" || m.dryRun !== false || !Date.parse(m.deployedAtIso))
  throw Error("A completed Preprod deployment is required. README unchanged.");
const {settings,vestingMarket,linearVesting,unspendable}=m.validators;
const validators=load("blueprint/plutus.json").validators;
for (const [name,script] of [["linear_vesting",linearVesting],["unspendable",unspendable]]) {
  if (!validators.some(v=>v.title.startsWith(name+".") && v.hash===script.hash))
    throw Error("Rebuild or redeploy: blueprint mismatch for "+name);
}
const rows=[
  ["Linear vesting",linearVesting.address],
  ["Reference host",unspendable.address],
  ["Settings",settings.address],
  ["Marketplace",vestingMarket.address],
];
if (rows.some(([,a])=>!/^addr_test1[a-z0-9]+$/.test(a)) ||
    !/^[0-9a-f]{56}$/.test(settings.policyId) ||
    ![settings.utxoTxHash,linearVesting.refTxHash].every(h=>/^[0-9a-f]{64}$/.test(h)))
  throw Error("Incomplete or invalid manifest. README unchanged.");
const path=fileURLToPath(new URL("README.md",root));
const readme=readFileSync(path,"utf8");
const section=/<!-- deployment:start -->[\s\S]*?<!-- deployment:end -->/;
if (!section.test(readme)) throw Error("Missing README deployment markers.");
const lines=["<!-- deployment:start -->","Preprod deployment recorded "+new Date(m.deployedAtIso).toISOString(),"",
  ...rows.map(([name,address])=>"- "+name+" address `"+address+"`"),
  "- Settings policy `"+settings.policyId+"`",
  "- Settings transaction `"+settings.utxoTxHash+"`",
  "- Reference scripts transaction `"+linearVesting.refTxHash+"`",
  "<!-- deployment:end -->"];
writeFileSync(path,readme.replace(section,lines.join("\n")));
