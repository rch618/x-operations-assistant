"use strict";

// Offline handoff. Build an article bundle for Studio without browser or account access.
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const JSZip = require("./vendor/jszip.min.js");
globalThis.marked = require("./vendor/marked.umd.js");
require("./preview.js");

const mib = 1024 * 1024;
function inside(root, filename) {
  const relative = path.relative(root, filename);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep).some(part => part.startsWith("."))) {
    throw new Error("File is outside the selected folder or hidden: " + filename);
  }
  return relative.split(path.sep).join("/");
}

async function prepare(input, mediaRoot, output) {
  if (!/\.(?:md|markdown|txt|mdown|mkd)$/i.test(input)) throw new Error("Expected a Markdown file");
  const document = await fs.realpath(input);
  const root = await fs.realpath(mediaRoot || path.dirname(document));
  const articlePath = inside(root, document);
  const info = await fs.stat(document);
  if (!info.isFile() || info.size > 8 * mib) throw new Error("Expected a file up to 8 MiB");
  const text = new TextDecoder("utf-8", {fatal:true}).decode(await fs.readFile(document));
  if (!text.trim() || text.includes("\0")) throw new Error("Empty or invalid manuscript");
  const analysis = StudioPreview.analyze(text, articlePath);
  const archive = new JSZip();
  archive.file(articlePath, text);
  const images = new Set();
  let budget = info.size;
  for (const item of analysis.assets) {
    if (!["image", "cover"].includes(item.kind) || /^(https?:\/\/|data:image\/)/i.test(item.src)) continue;
    const ref = decodeURIComponent(item.src.split(/[?#]/, 1)[0]);
    if (/^(?:[\\/]|[a-z][\w+.-]*:)/i.test(ref) || !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(ref)) {
      throw new Error("Use a relative image path at line " + item.line);
    }
    const file = path.resolve(path.dirname(document), ref);
    const entry = inside(root, file);
    if (images.has(entry)) continue;
    const resolved = await fs.realpath(file);
    inside(root, resolved);
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size > 32 * mib) throw new Error("Invalid image: " + entry);
    budget += stat.size;
    if (budget > 60 * mib || images.size >= 250) throw new Error("Bundle exceeds the local inbox limit");
    archive.file(entry, await fs.readFile(resolved));
    images.add(entry);
  }
  const inbox = path.resolve(output || path.join(os.homedir(), "X-Operations", "Inbox"));
  await fs.mkdir(inbox, {recursive:true});
  const suffix = crypto.randomUUID().slice(0, 8);
  const destination = path.join(inbox, path.parse(document).name.slice(0, 72) + "-" + suffix + ".xops.zip");
  const data = await archive.generateAsync({type:"nodebuffer"});
  const temporary = destination + ".partial";
  await fs.writeFile(temporary, data, {flag:"wx"});
  await fs.rename(temporary, destination);
  return {status:"prepared_locally", title:analysis.title, images:images.size, file:destination};
}
module.exports = {prepare};
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === "--direct") {
    require("./agent-direct.cjs").run(args.slice(1), inside).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  } else if (args.length < 1 || args.length > 3 || args.some(arg => arg.startsWith("--"))) {
    console.error("Usage: node agent.cjs ARTICLE.md [MEDIA_ROOT] [INBOX]");
    process.exitCode = 2;
  } else {
    prepare(...args).then(result => console.log(JSON.stringify(result))).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}
