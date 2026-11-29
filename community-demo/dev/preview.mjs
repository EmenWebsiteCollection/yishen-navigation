import { createServer } from "node:http";
import worker from "../dist/server/index.js";
import { createLocalDatabase } from "./local-db.mjs";

const host = "127.0.0.1";
const port = Number(process.env.YIMEN_PREVIEW_PORT ?? "8789");
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("YIMEN_PREVIEW_PORT 须为 0 到 65535 之间的整数。");
}
const env = { DB: createLocalDatabase() };

const server = createServer(async (incoming, outgoing) => {
  try {
    const origin = "http://" + host + ":" + server.address().port;
    const url = new URL(incoming.url, origin);
    if (url.origin !== origin) {
      outgoing.writeHead(400);
      outgoing.end();
      return;
    }
    const headers = new Headers(incoming.headers);
    // Local preview is for anonymous browsing. Platform identity is supplied only by Sites.
    headers.delete("oai-authenticated-user-id");
    headers.delete("oai-authenticated-user-email");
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
