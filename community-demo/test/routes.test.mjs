import { test } from "node:test";
import assert from "node:assert/strict";
import { communityPage } from "../shared/routes.js";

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
