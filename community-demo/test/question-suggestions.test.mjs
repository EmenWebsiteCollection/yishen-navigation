import assert from "node:assert/strict";
import { test } from "node:test";
import {
  indexSuggestionPosts, questionSuggestions, questionTerms, suggestionCandidates, suggestionQuery,
} from "../ui/question-suggestions.js";

test("发问提示忽略通用词，沿用全角和推免同义词规范",()=>{
  assert.deepEqual(questionTerms("如何"),[]);
  const title="请问如何准备ＡＩ推免";
  const terms=questionTerms(title);
  assert.ok(terms.includes("ai"));
  assert.ok(terms.includes("推免"));
  assert.ok(!terms.includes("准备"));
  const posts=[
    {id:"first",title:"AI 保研怎么准备？",type:"question",accepted:"reply-1",replies:[{id:"reply-1"},{id:"child",parent:"reply-1"}]},
    {id:"second",title:"入学经验",body:"讨论过推免。",type:"question",replies:[]},
    {id:"official",title:"AI 推免",type:"letter",replies:[]},
    {id:"unrelated",title:"校内食堂",type:"question",replies:[]},
  ];
  assert.deepEqual(questionSuggestions(posts,title,terms).map(item=>[item.id,item.answers,item.accepted]),[
    ["first",1,true],["second",0,false],
  ]);
});

test("全角半角和同义词在标题、正文与缓存索引里按同一套规则归一化",()=>{
  const terms=questionTerms("ＡＩ 保研 材料");
  assert.ok(terms.includes("ai"));
  assert.ok(terms.includes("推免"));
  assert.ok(!terms.includes("保研"));
  // 用全角标题取出的关键词，能命中标题写作「推荐免试」、正文写作「推免」的帖子。
  const posts=[
    {id:"heading",title:"ＡＩ 推荐免试怎么准备？",type:"question",replies:[]},
    {id:"body",title:"材料清单",body:"ＡＩ 保研 材料在这里。",type:"question",replies:[]},
    {id:"semi",title:"AI 推免经验",type:"question",replies:[]},
  ];
  assert.deepEqual(questionSuggestions(posts,"ＡＩ 保研 材料",terms).map(item=>item.id),["heading","semi","body"]);
  const index=indexSuggestionPosts(posts);
  assert.equal(index.get("heading").heading,"ai推免怎么准备");
  assert.equal(index.get("body").body,"ai推免材料在这里");
  assert.deepEqual(questionSuggestions(posts,"ＡＩ 保研 材料",terms,index).map(item=>item.id),["heading","semi","body"]);
});

test("空标题不产生关键词，也不产生提示",()=>{
  assert.deepEqual(questionTerms(""),[]);
  assert.deepEqual(questionTerms("   "),[]);
  assert.deepEqual(questionTerms("ＡＩ"),[]);
  const posts=[{id:"q",title:"推免材料怎么准备？",type:"question",replies:[]}];
  assert.deepEqual(questionSuggestions(posts,"",[]),[]);
});

test("服务端不可用时整条链路回退到本地匹配，不发请求",()=>{
  const title="请问如何准备推免材料";
  const terms=questionTerms(title);
  assert.deepEqual([...terms].sort(),["材料","推免"].sort());
  // state.feedQueryAvailable 为 false（#313 未合并时是 undefined）时不构造远程查询。
  assert.equal(suggestionQuery(false,terms),null);
  assert.equal(suggestionQuery(undefined,terms),null);
  assert.equal(suggestionQuery(undefined,[]),null);
  const local=[{id:"local",title:"推免材料怎么准备？",type:"question",replies:[{id:"reply-1"}]}];
  const remotePost={id:"remote",title:"推免材料清单",type:"question",replies:[]};
  const query=suggestionQuery(true,terms).toString();
  for (const remote of [null,{query:"stale",posts:[remotePost]}]) {
    const candidates=suggestionCandidates(local,remote,query);
    assert.deepEqual(candidates.map(post=>post.id),["local"]);
    assert.deepEqual(questionSuggestions(candidates,title,terms).map(item=>[item.id,item.answers]),[["local",1]]);
  }
});

test("远程查询按相关度挑候选：全部关键词入参，标题命中优先",()=>{
  const terms=["推免","材料","时间","流程","注意"];
  const params=suggestionQuery(true,terms);
  assert.equal(params.get("view"),"question");
  assert.notEqual(params.get("sort"),"replies");
  assert.equal(params.get("q"),terms.join(" "));
  assert.ok(Number(params.get("limit"))>8);
  // 正文命中 5 个词（5 分）也排在同 1 个标题命中的帖子之后，避免只按得分把标题更贴近的帖子挤掉。
  const posts=[
    {id:"body-only",title:"经验分享",body:"推免 材料 时间 流程 注意",type:"question",replies:[]},
    {id:"title",title:"推免材料清单",type:"question",replies:[]},
    {id:"weak",title:"开学准备",type:"question",replies:[]},
  ];
  assert.deepEqual(questionSuggestions(posts,"推免材料",terms).map(item=>item.id),["title","body-only"]);
  const merged=suggestionCandidates([{id:"local",title:"本地帖子",type:"question",replies:[]}],
    {query:params.toString(),posts},params.toString());
  assert.deepEqual(merged.map(post=>post.id),["local","body-only","title","weak"]);
});
