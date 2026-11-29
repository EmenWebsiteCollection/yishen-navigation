import { createHash } from "node:crypto";
import { mkdir, copyFile } from "node:fs/promises";
import { build } from "esbuild";

const ui = await build({
  entryPoints:["ui/CommunityApp.jsx"], outdir:"bundle", bundle:true, write:false,
  format:"esm", minify:true, target:"es2022", define:{"process.env.NODE_ENV":'"production"'}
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
<title>依门社区 · 跨校交流</title><meta name="description" content="跨校聊课程、升学、科研和就业。">
<link rel="icon" href="data:,"><link rel="stylesheet" href="${urls.css}">
</head><body><div id="root"></div><script type="module" src="${urls.js}"></script></body></html>`;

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
await build({...backend,entryPoints:["server/supabase-worker.js"],outfile:"dist/supabase/index.js",
  platform:"node",conditions:["workerd"],external:["cloudflare:*"]});
await mkdir("dist/.openai",{recursive:true});
await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
