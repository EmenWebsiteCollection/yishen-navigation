import assert from "node:assert/strict";
import { test } from "node:test";
import { questionSuggestions, questionTerms } from "../ui/question-suggestions.js";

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
