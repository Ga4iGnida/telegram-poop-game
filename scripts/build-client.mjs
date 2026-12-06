import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { transform } from "esbuild";

const root = process.cwd();

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { recursive: true })) {
    if (typeof entry === "string" && entry.endsWith(".js") && !entry.endsWith(".min.js")) {
      results.push(`${dir}/${entry.replace(/\\/g, "/")}`);
    }
  }
  results.sort();
  return results;
}

const jsFiles = [
  "static/game/sfx.js",
  ...collectJsFiles("static/game/js"),
];

let totalJs = 0;
const jsOutputs = [];
for (const rel of jsFiles) {
  const src = fs.readFileSync(path.join(root, rel), "utf8");
  const out = await transform(src, { loader: "js", minify: true, target: "es2020", charset: "utf8" });
  fs.writeFileSync(path.join(root, rel.replace(/\.js$/, ".min.js")), out.code);
  jsOutputs.push(out.code);
  totalJs += out.code.length;
}

const cssSrc = fs.readFileSync(path.join(root, "static/game/style.css"), "utf8");
const cssOut = await transform(cssSrc, { loader: "css", minify: true });
fs.writeFileSync(path.join(root, "static/game/style.min.css"), cssOut.code);

const version = createHash("sha256")
  .update(jsOutputs.join("\n"))
  .update(cssOut.code)
  .digest("hex")
  .slice(0, 10);
const indexPath = path.join(root, "static/game/index.html");
const indexHtml = fs.readFileSync(indexPath, "utf8");
const nextIndex = indexHtml.replace(/(\/game\/[^"']+\.(?:js|css))\?v=[^"']+/g, `$1?v=${version}`);
if (nextIndex !== indexHtml) fs.writeFileSync(indexPath, nextIndex);

console.log(`esbuild ok: ${jsFiles.length} JS files (${(totalJs / 1024).toFixed(1)} KB min), style.min.css (${(cssOut.code.length / 1024).toFixed(1)} KB min), client v${version}`);
