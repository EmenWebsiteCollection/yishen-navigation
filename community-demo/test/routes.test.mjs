import { test } from "node:test";
import assert from "node:assert/strict";
import { communityJoinReturn, communityPage } from "../shared/routes.js";

test("社区旧链接和新成员入口可直接打开", () => {
  assert.deepEqual(communityPage("/"), { screen: "home" });
  assert.deepEqual(communityPage("/forum/"), { screen: "home" });
  assert.deepEqual(communityPage("/forum/p-123"), { screen: "thread", postId: "p-123" });
  assert.deepEqual(communityPage("/u/00000000-0000-4000-8000-000000000000"),
    { screen: "member", profileId: "00000000-0000-4000-8000-000000000000" });
  assert.deepEqual(communityPage("/profile/"), { screen: "profile", ownProfile: true });
  assert.deepEqual(communityPage("/profile/security"), { screen: "security", ownProfile: true });
  assert.deepEqual(communityPage("/join"), { screen: "join" });
  assert.deepEqual(communityPage("/review"), { screen: "review" });
});

test("未知页面与未支持的深链接不被识别成社区首页", () => {
  for (const path of ["/random", "/forum/a/b", "/u/not-an-id", "/profile/private", "/api/community"]) {
    assert.deepEqual(communityPage(path), { screen: "missing" });
  }
});

test("入会后保留站内帖子锚点并拒绝外站或循环目标", () => {
  const origin = "https://community.test";
  assert.equal(communityJoinReturn("/forum/p-123#reply-r-1",origin),"/forum/p-123#reply-r-1");
  assert.equal(communityJoinReturn("/?screen=%2Fforum%2Fp-123#answers",origin,true),"/?screen=%2Fforum%2Fp-123#answers");
  assert.equal(communityJoinReturn("/forum/p-123#invite=0000000000000000",origin),"/forum/p-123");
  for (const target of ["//example.test/forum/p-123","/\\example.test/forum/p-123","/join","/missing","https://community.test/"]) {
    assert.equal(communityJoinReturn(target,origin),"");
  }
});
