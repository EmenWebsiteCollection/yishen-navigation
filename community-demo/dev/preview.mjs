import { createServer } from "node:http";
import worker from "../dist/server/index.js";
import { createLocalDatabase } from "./local-db.mjs";
import { createObjectStore } from "./object-store.mjs";
import { identity } from "../server/membership.js";

const host = "127.0.0.1";
const port = Number(process.env.YIMEN_PREVIEW_PORT ?? "8789");
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("YIMEN_PREVIEW_PORT 须为 0 到 65535 之间的整数。");
}
const env = { DB: createLocalDatabase(), AVATARS: createObjectStore(), ATTACHMENTS: createObjectStore() };
const simulate = process.env.YIMEN_PREVIEW_ACCOUNTS === "1";
const accounts = {a:"模拟同学 A（已受邀）",b:"模拟同学 B（待邀请）",reviewer:"模拟审核员",mentor:"模拟宗主",dev:"模拟开发组"};
const signIn = "/trial-signin", signOut = "/trial-signout";
function assignPreviewIdentity(headers,account) {
  headers.set("oai-authenticated-user-id","local-preview/" + account);
  headers.set("oai-authenticated-user-email",account + "@example.test");
}
if (simulate) {
  Object.assign(env,{
    YIMEN_PREVIEW_ACCOUNTS:"1",
    COMMUNITY_ACCOUNT_NUMBERS_ENABLED:process.env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED ?? "1",
    COMMUNITY_IDENTITY_GROUPS:process.env.COMMUNITY_IDENTITY_GROUPS ?? "依门内部测试群",
    COMMUNITY_REVIEWERS:"reviewer@example.test",
    COMMUNITY_MENTORS:"mentor@example.test",
    COMMUNITY_PREVIEW_MENTOR_ID:"local-preview/mentor",
    COMMUNITY_DEVELOPERS:"dev@example.test",
  });
  const headers = new Headers();
  assignPreviewIdentity(headers,"a");
  const admitted = await identity(new Request("http://127.0.0.1",{headers}),env);
  const invitedHeaders=new Headers();
  assignPreviewIdentity(invitedHeaders,"b");
  const invited=await identity(new Request("http://127.0.0.1",{headers:invitedHeaders}),env);
  env.COMMUNITY_PREVIEW_PHONE_OWNERS=admitted.id+","+invited.id;
  env.DB.prepare("INSERT INTO pilot_members(owner,verifier,code_expires,verified_at) VALUES(?,?,0,?)")
    .bind(admitted.id,"local-preview",Date.now()).run();
}

function sessionRedirect(url, outgoing, value, age) {
  const requested = url.searchParams.get("return_to");
  const next = new URL(requested?.startsWith("/") ? requested : "/",url.origin);
  outgoing.writeHead(303,{
    Location:next.origin === url.origin ? next.href : url.origin + "/",
    "Set-Cookie":"preview_account=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + age,
    "Cache-Control":"no-store",
  });
  outgoing.end();
}

async function simulatedLogin(incoming, outgoing, url) {
  if (incoming.method === "GET" && url.pathname === signOut) return sessionRedirect(url,outgoing,"",0);
  if (incoming.method === "GET") {
    outgoing.writeHead(200,{
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
      "Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    outgoing.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <title>选择本机测试身份</title><h1>选择本机测试身份</h1><p>以下账号和核验码仅供这台电脑上的模拟测试。</p>
      <form method="post">${Object.entries(accounts).map(([id,label])=>
        `<p><button name="account" value="${id}">${label}</button></p>`).join("")}</form><a href="/">回到社区</a>`);
    return;
  }
  if (url.pathname === signIn && incoming.method === "POST" &&
      incoming.headers.origin === url.origin && Number(incoming.headers["content-length"]) <= 100) {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const account = new URLSearchParams(Buffer.concat(chunks).toString()).get("account");
    if (Object.hasOwn(accounts,account)) return sessionRedirect(url,outgoing,account,7200);
  }
  outgoing.writeHead(403).end();
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const origin = "http://" + host + ":" + server.address().port;
    const url = new URL(incoming.url, origin);
    if (url.origin !== origin || incoming.headers.host !== url.host) {
      outgoing.writeHead(400);
      outgoing.end();
      return;
    }
    if (simulate && [signIn,signOut].includes(url.pathname)) return await simulatedLogin(incoming,outgoing,url);
    const headers = new Headers(incoming.headers);
    headers.delete("oai-authenticated-user-id");
    headers.delete("oai-authenticated-user-email");
    if (simulate) {
      // 仅由本机测试登录选择固定的虚构账号。线上构建不会打包此文件。
      const cookie = /(?:^|;\s*)preview_account=([a-z]+)(?:;|$)/.exec(headers.get("cookie") || "");
      if (cookie && Object.hasOwn(accounts,cookie[1])) assignPreviewIdentity(headers,cookie[1]);
    }
    const options = { method: incoming.method, headers };
    if (incoming.method !== "GET" && incoming.method !== "HEAD") {
      options.body = incoming;
      options.duplex = "half";
    }
    const response = await worker.fetch(new Request(url, options), env);
    const body = Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(body);
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    outgoing.end("本机预览出错，请查看终端输出。");
  }
});

server.listen(port, host, () => {
  console.log("依门社区本机预览 http://" + host + ":" + server.address().port + "/");
});
