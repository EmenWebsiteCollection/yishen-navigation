import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicationScreen, screenPublication } from "../server/publication-screen.js";

const ordinary={title:"课程问题",body:"请问怎样查实验课的报告格式？",metadata:["课程笔记.pdf"]};

test("发布入口默认用本地词语匹配，补充评估仅可送人工复核",async context=>{
  const network=context.mock.method(globalThis,"fetch",()=>{throw new Error("离线筛选不应访问网络");});
  assert.deepEqual(await screenPublication(ordinary),{decision:"allow",reason:""});
  assert.equal(network.mock.callCount(),0);
  const received=[];
  const screen=createPublicationScreen(async text=>{
    received.push(text);
    return true;
  });
  const flagged=await screen(ordinary);
  assert.equal(flagged.decision,"review");
  assert.equal(flagged.priority,false);
  assert.deepEqual(received,[{title:ordinary.title,body:ordinary.body}]);

  assert.equal((await screen({...ordinary,body:"推免走内部名额。实习需要预付报名费。"})).priority,true);
  assert.equal((await screen({...ordinary,metadata:["演示号码139 0000 0000.pdf"]})).decision,"revise");
  assert.equal(received.length,1);
});

test("补充评估失败或返回非约定结果时沿用本地结论",async ()=>{
  const expected=await screenPublication(ordinary);
  const invalid=createPublicationScreen(async ()=>({decision:"revise"}));
  const failed=createPublicationScreen(async ()=>{throw new Error("本机模拟失败");});
  assert.deepEqual(await invalid(ordinary),expected);
  assert.deepEqual(await failed(ordinary),expected);
});
