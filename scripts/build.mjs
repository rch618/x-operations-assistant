import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const template = path.join(root, "extension");
const [raw, ...extra] = process.argv.slice(2);
const account = raw?.replace(/^@/, "").toLowerCase();
if (!account || extra.length || !/^[a-z0-9_]{1,15}$/.test(account)) {
  console.error("Usage: node scripts/build.mjs X_USERNAME");
  process.exit(2);
}
const destination = path.join(root, "dist", account);
function ensureFolder(folder) {
  if (!fs.existsSync(folder)) fs.mkdirSync(folder);
  const stat = fs.lstatSync(folder);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error("Unsafe build directory");
}
function write(target, data) {
  if (fs.existsSync(target)) {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("Unsafe output file");
  }
  fs.writeFileSync(target, data);
}
function render(src, dest) {
  ensureFolder(dest);
  for (const entry of fs.readdirSync(src, {withFileTypes:true})) {
    if (entry.isSymbolicLink()) throw Error("Unexpected symlink in extension");
    const name = entry.name;
    const source = path.join(src, name);
    const output = path.join(dest, name);
    if (entry.isDirectory()) {render(source, output);continue;}
    if (/^agent-(pair\.json|ego-.*\.json)/.test(name)) continue;
    if (!entry.isFile() || !/\.(?:png|js|cjs|css|html|ps1|txt|md|json)$/.test(name)) throw Error("Unexpected input: "+name);
    const data = fs.readFileSync(source);
    write(output, name.endsWith(".png") ? data : data.toString("utf8").replaceAll("__XOPS_ACCOUNT__",account));
  }
}
ensureFolder(path.join(root,"dist"));
const pair = path.join(destination,"studio","agent-pair.json");
if (fs.existsSync(pair) && JSON.parse(fs.readFileSync(pair,"utf8")).until > Date.now())
  throw Error("Wait for active pairing to finish before rebuilding.");
render(template, destination);
write(pair, "{}\n");
for (const name of ["LICENSE","THIRD_PARTY.md"]) write(path.join(destination,name),fs.readFileSync(path.join(root,name)));
console.log("Load unpacked: "+destination);
