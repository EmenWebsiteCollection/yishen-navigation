import {assets,html} from "site:assets";
import {api} from "./api.js";
import {communityPage} from "../shared/routes.js";

const pagePolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  "frame-ancestors 'self' https://chatgpt.com",
].join("; ");

async function serve(request,env,previewUser) {
  const path=new URL(request.url).pathname;
  if (path.startsWith("/api/")) return api(request,env,previewUser);
  if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
  const asset=Object.hasOwn(assets,path) ? assets[path] : null;
  const page = communityPage(path).screen !== "missing";
  const document = request.headers.get("Accept")?.includes("text/html");
  if (!asset && !page && !document) return new Response(null,{status:404});
  return new Response(request.method==="HEAD" ? null : asset?.body ?? html,{headers:{
    "Content-Type":(asset?.type ?? "text/html")+"; charset=utf-8",
    "Cache-Control":asset ? "public, max-age=31536000, immutable" : "no-cache",
    "Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
    ...(asset ? {} : {
      "Content-Security-Policy":pagePolicy,
      "Permissions-Policy":"camera=(), microphone=(), geolocation=()",
    }),
  },status:asset || page ? 200 : 404});
}

export default {fetch:(request,env)=>serve(request,env)};

export function fetchLocalPreview(request,env,previewUser) {
  return serve(request,env,previewUser);
}
