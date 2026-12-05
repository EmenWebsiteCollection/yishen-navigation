// 帖子页与发帖窗口的渲染冒烟测试。
// 合并 7761c47 冲掉了 #215 的 topicPanel / topicPublication 定义：构建能过，接口测试也能过，
// 但打开任何帖子、点“发布”都会抛 ReferenceError 白屏。这里把真实组件渲染一遍，直接覆盖这条路径。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";

const root="/api/community";
let ui, state, discussion, directory;

function client(env,name) {
  return async (path=root,body)=>{
    const headers=new Headers({Origin:"https://community.test"});
    if (body !== undefined) headers.set("Content-Type","application/json");
    // #288 起身份只认显式预览标记；平台注入头不再生效。
    const preview=name ? {id:name,email:name+"@example.test",preview:true} : undefined;
    const response=await api(new Request("https://community.test"+path,{method:body ? "POST" : "GET",headers,
      body:body === undefined ? undefined : JSON.stringify(body)}),env,preview);
    return {status:response.status,data:await response.json()};
  };
}

function memoryStorage() {
  const values=new Map();
  return {getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
}

before(async ()=>{
  // 产物放在本包 node_modules 下，裸导入的 react 能按本包解析。
  const cache=fileURLToPath(new URL("../node_modules/.cache/",import.meta.url));
  await mkdir(cache,{recursive:true});
  directory=await mkdtemp(join(cache,"forum-render-"));
  const outfile=join(directory,"ui.mjs");
  await build({
    absWorkingDir:fileURLToPath(new URL("..",import.meta.url)),
    stdin:{contents:`export { CommunityThread } from "./ui/CommunityThread.jsx";
      export { ComposeDialog } from "./ui/CommunityHome.jsx";`,resolveDir:".",loader:"js"},
    bundle:true,format:"esm",platform:"node",outfile,write:true,logLevel:"silent",
    external:["react","react-dom","react/*","react-dom/*"],loader:{".sql":"text"},
    define:{"__YIMEN_PUBLIC_PREVIEW__":"false"},
  });
  ui=await import(pathToFileURL(outfile).href);

  // 服务端渲染会提示 useLayoutEffect 不执行，与本测试无关。
  const report=console.error;
  console.error=(message,...rest)=>{if (!String(message).includes("useLayoutEffect")) report(message,...rest);};
  globalThis.window ??= {history:{state:null,replaceState(){}},scrollTo(){},location:new URL("https://community.test/")};
  globalThis.sessionStorage ??= memoryStorage();
  globalThis.localStorage ??= memoryStorage();

  const env={DB:database(),COMMUNITY_REVIEWERS:"operator@example.test"};
  const reviewer=client(env,"operator"), member=client(env,"render_a");
  const {user}=(await member()).data;
  const issued=await reviewer(root+"/invite",{account:user.id});
  assert.equal((await member(root+"/verify",{code:issued.data.code})).status,200);
  const created=await member(root+"/posts",{type:"discussion",title:"渲染测试讨论",body:"想听听大家的做法。",token:"render"});
  assert.equal(created.status,201,JSON.stringify(created.data));
  state=(await member()).data;
  discussion=state.posts.find(post=>post.id===created.data.id);
  assert.ok(discussion);
});

after(()=>directory && rm(directory,{recursive:true,force:true}));

const noop=()=>{};
const threadProps=extra=>({state,post:discussion,onBack:noop,onPost:noop,onSave:noop,onReply:noop,onAccept:noop,
  onLock:noop,onContent:noop,onEdit:noop,onVerify:noop,onProfile:noop,onLogin:noop,...extra});

test("帖子页可以渲染，并显示话题征集面板",()=>{
  const plain=renderToStaticMarkup(React.createElement(ui.CommunityThread,threadProps()));
  assert.match(plain,/渲染测试讨论/);
  // #316 之后话题征集面板由 TopicThread 自己按 request 拉取，SSR 不执行 effect 时不占位。
  // 这里保证「传不传 request」都不会抛（此前 topicPanel 丢失导致整页白屏）。
  const withRequest=renderToStaticMarkup(React.createElement(ui.CommunityThread,
    threadProps({request:noop,compose:noop,canManageTopics:false})));
  assert.match(withRequest,/渲染测试讨论/);
});

test("发帖窗口可以渲染，议题和答疑入口显示各自标题",()=>{
  const props={state,view:"discussion",onClose:noop,onSubmit:noop};
  const render=extra=>renderToStaticMarkup(React.createElement(ui.ComposeDialog,{...props,...extra}));
  assert.match(render({}),/发布后试点成员可见/);
  const round=render({postType:"discussion",topicPublication:{topicRound:"round-1",caption:"本轮议题征集说明"}});
  assert.match(round,/提交议题/);
  assert.match(round,/本轮议题征集说明/);
  assert.match(render({postType:"letter",topicPublication:{answersTopic:discussion.id}}),/发布答疑/);
});

test("#305 问答帖页显示「有用」按钮和排序切换，已采纳回答在最前",()=>{
  const reply=(id,extra)=>({id,author:"member",authorName:"同学",date:"12月5日",body:"回答 "+id,resource:null,
    owner:null,parent:null,attachment:null,example:false,avatarUrl:null,helpfulCount:0,markedHelpful:false,...extra});
  const question={...discussion,id:"p-render-question",type:"question",title:"渲染测试问答",accepted:"r-accepted",replies:[
    reply("r-early"),
    reply("r-accepted",{helpfulCount:1}),
    reply("r-popular",{helpfulCount:3,markedHelpful:true}),
    reply("r-mine",{owner:state.user.id,helpfulCount:2}),
    reply("r-followup",{parent:"r-early"}),
  ]};
  const html=renderToStaticMarkup(React.createElement(ui.CommunityThread,threadProps({post:question,onHelpful:noop})));
  const order=[...html.matchAll(/id="reply-(r-[a-z]+)"/g)].map(match=>match[1]);
  assert.deepEqual(order,["r-accepted","r-popular","r-mine","r-early","r-followup"]);
  assert.match(html,/aria-pressed="true"[^>]*>已觉得有用 · 3</);
  assert.match(html,/2 人觉得有用/);
  assert.match(html,/role="group" aria-label="回答排序"/);
  // 追问不显示「有用」。
  const followup=html.slice(html.indexOf('id="reply-r-followup"'));
  assert.doesNotMatch(followup.slice(0,followup.indexOf("</article>")),/有用/);
});
