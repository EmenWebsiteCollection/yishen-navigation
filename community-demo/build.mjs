import { createHash } from "node:crypto";
import { mkdir, copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const publicPreview = process.argv.includes("--public-preview");
// 本机预览入口只在显式传入 --preview 时额外打包，正式构建不含 fetchLocalPreview。
const localPreview = process.argv.includes("--preview");
const ui = await build({
  absWorkingDir:fileURLToPath(new URL(".",import.meta.url)),
  entryPoints:["ui/CommunityApp.jsx"], outdir:"bundle", bundle:true, write:false,
  format:"esm", minify:true, target:"es2022", loader:{".sql":"text"},
  external:publicPreview ? ["node:module"] : [],
  define:{"process.env.NODE_ENV":'"production"',"__YIMEN_PUBLIC_PREVIEW__":String(publicPreview)}
});
const assets = {}, urls = {};
for (const file of ui.outputFiles) {
  const extension = file.path.split(".").at(-1);
  const hash = createHash("sha256").update(file.contents).digest("hex").slice(0,12);
  const url = "/assets/community-" + hash + "." + extension;
  urls[extension]=url;
  assets[url]={body:file.text, type:extension === "js" ? "text/javascript" : "text/css"};
}
const html = `<!doctype html>
<html lang="zh-CN" data-community="public"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${publicPreview ? "依门社区 · 内部测试" : "依门社区 · 跨校交流"}</title><meta name="description" content="跨校聊课程、升学、科研和就业。">
<link rel="icon" href="data:,"><link rel="stylesheet" href="${urls.css}">
</head><body><div id="root"></div><script type="module" src="${urls.js}"></script></body></html>`;

if (publicPreview) {
  const directory = "dist/client";
  await mkdir(directory + "/assets",{recursive:true});
  await writeFile(directory + "/index.html",html);
  for (const [path,asset] of Object.entries(assets)) await writeFile(directory + path,asset.body);
  for (const file of ["pglite.wasm","pglite.data","initdb.wasm"]) {
    await copyFile(new URL(file,import.meta.resolve("@electric-sql/pglite")),directory + "/assets/" + file);
  }
  process.exit(0);
}

const backend = {
  bundle:true, format:"esm", target:"es2022", plugins:[{
    name:"community-assets",setup(build) {
      build.onResolve({filter:/^site:assets$/},()=>({path:"assets",namespace:"embedded"}));
      build.onLoad({filter:/.*/,namespace:"embedded"},()=>({
        contents:"export const assets="+JSON.stringify(assets)+";export const html="+JSON.stringify(html)+";",
        loader:"js"
      }));
    }
  }],
};
await build({...backend,entryPoints:["server/worker.js"],outfile:"dist/server/index.js",platform:"browser"});
if (localPreview) await build({...backend,entryPoints:["dev/preview-worker.js"],outfile:"dist/server/preview.js",platform:"browser"});
await build({...backend,entryPoints:["server/supabase-worker.js"],outfile:"dist/supabase/index.js",
  platform:"node",conditions:["workerd"],external:["cloudflare:*"]});
await mkdir("dist/.openai",{recursive:true});
await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
