import {serve} from "../server/serve.js";

// 仅供本机预览构建使用：`node build.mjs --preview` 会把它单独打包成 dist/server/preview.js。
// 正式入口 server/worker.js 与 dist/server/index.js 不包含这个导出，部署环境拿不到预览入口。
export function fetchLocalPreview(request,env,previewUser) {
  return serve(request,env,previewUser);
}
