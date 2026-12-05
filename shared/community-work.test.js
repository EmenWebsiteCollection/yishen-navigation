import assert from "node:assert/strict";
import { test } from "node:test";
import { communityWorkLink, workIdFromResource, workResourceId } from "./community-work.js";

test("只有公开作品和明确配置的 HTTPS 论坛生成讨论入口",()=>{
  const id = "00000000-0000-4000-8000-000000000111";
  const work = {id,visibility:"public"};
  assert.equal(communityWorkLink("https://community.test/",work),"https://community.test/?work="+id);
  assert.equal(communityWorkLink(undefined,work),"");
  assert.equal(communityWorkLink("https://community.test/",{...work,visibility:"private"}),"");
  assert.equal(communityWorkLink("http://community.test/",work),"");
  assert.equal(workIdFromResource(workResourceId(id)),id);
  assert.equal(workIdFromResource("recommendation"),"");
});
