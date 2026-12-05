import assert from "node:assert/strict";
import { test } from "node:test";
import { pageTitle, communitySiteName } from "../ui/document-title.js";

test("帖子页标题跟随帖子，拿不到帖子时只显示站点名", () => {
  assert.equal(pageTitle({ screen: "thread", postId: "p-1" }, { post: { title: "选课怎么选" } }),
    "选课怎么选 · " + communitySiteName);
  // 未入会、无权限或帖子已撤回：不能把帖子标题写进标签页。
  assert.equal(pageTitle({ screen: "thread", postId: "p-1" }, {}), communitySiteName);
  assert.equal(pageTitle({ screen: "thread", postId: "p-1" }, { post: null }), communitySiteName);
});

test("搜索与栏目各自有标题", () => {
  assert.equal(pageTitle({ screen: "home", query: "  保研  " }), "搜索：保研 · " + communitySiteName);
  assert.equal(pageTitle({ screen: "home", view: "knowledge" }, { viewLabel: "经验与资源" }),
    "经验与资源 · " + communitySiteName);
  assert.equal(pageTitle({ screen: "home", view: "all", query: " " }), communitySiteName);
});

test("个人主页用昵称，其余页面用固定名称", () => {
  assert.equal(pageTitle({ screen: "member", profileId: "u-1" }, { profileName: "小明" }), "小明 · " + communitySiteName);
  assert.equal(pageTitle({ screen: "member", profileId: "u-1" }), communitySiteName);
  assert.equal(pageTitle({ screen: "profile", ownProfile: true }), "我的主页 · " + communitySiteName);
  const cases = {
    review: "审核台",
    join: "加入试点",
    activities: "活动招募",
    security: "账号安全",
  };
  for (const [screen, label] of Object.entries(cases)) {
    assert.equal(pageTitle({ screen }), label + " · " + communitySiteName);
  }
  assert.equal(pageTitle({ screen: "missing" }), communitySiteName);
  assert.equal(pageTitle(undefined), communitySiteName);
});
