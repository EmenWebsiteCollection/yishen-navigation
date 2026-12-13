// #306 板块精选帖：权限、每板块上限、取消精选与列表排序。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";
import { orderPosts } from "../ui/feedSort.js";

const root = "/api/community";

function client(env, name) {
  return async (path = root, body) => {
    const headers = new Headers({Origin: "https://community.test"});
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const preview = name ? {id: name, email: name + "@example.test", preview: true} : undefined;
    const response = await api(new Request("https://community.test" + path, {
      method: body === undefined ? "GET" : "POST", headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }), env, preview);
    return {status: response.status, data: await response.json()};
  };
}

async function setup() {
  const env = {DB: database(), COMMUNITY_REVIEWERS: "operator@example.test"};
  const reviewer = client(env, "operator");
  const writer = client(env, "writer");
  const other = client(env, "other");
  for (const [who] of [[writer], [other]]) {
    const {user} = (await who()).data;
    const issued = await reviewer(root + "/invite", {account: user.id});
    assert.equal((await who(root + "/verify", {code: issued.data.code})).status, 200);
  }
  return {env, reviewer, writer, other};
}

async function publish(env, who, title, {type = "discussion", circle} = {}) {
  const result = await who(root + "/posts", {type, title, body: title + " 的正文内容，供精选测试使用。",
    token: "ft-" + Math.random().toString(36).slice(2), circle});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  // 精选只针对已公开的帖子；这里跳过风险复核，专测精选逻辑。
  await env.DB.prepare("UPDATE posts SET decision='allow' WHERE id=?").bind(result.data.id).run();
  return result.data.id;
}

test("#306 审核员可设精选，普通成员不行，取消后恢复原状", async () => {
  const {env, reviewer, writer, other} = await setup();
  const id = await publish(env, writer, "值得推荐的一条讨论");

  const denied = await other(root + "/posts/" + id + "/feature", {featured: true});
  assert.equal(denied.status, 403);

  const featured = await reviewer(root + "/posts/" + id + "/feature", {featured: true});
  assert.equal(featured.status, 200, JSON.stringify(featured.data));
  assert.equal(featured.data.featured, true);

  let snapshot = (await writer()).data;
  const post = snapshot.posts.find(item => item.id === id);
  assert.equal(post.featured, true);
  assert.equal(snapshot.canFeature, false);

  const reviewerSnapshot = (await reviewer()).data;
  assert.equal(reviewerSnapshot.canFeature, true);

  const unfeatured = await reviewer(root + "/posts/" + id + "/feature", {featured: false});
  assert.equal(unfeatured.data.featured, false);
  snapshot = (await writer()).data;
  assert.equal(snapshot.posts.find(item => item.id === id).featured, false);
});

test("#306 每个板块最多 3 篇精选，第 4 篇被拒", async () => {
  const {env, reviewer, writer} = await setup();
  const ids = [];
  for (let i = 1; i <= 4; i++) ids.push(await publish(env, writer, "推荐 " + i));
  for (const id of ids.slice(0, 3)) {
    assert.equal((await reviewer(root + "/posts/" + id + "/feature", {featured: true})).status, 200);
  }
  const fourth = await reviewer(root + "/posts/" + ids[3] + "/feature", {featured: true});
  assert.equal(fourth.status, 409);
  assert.match(fourth.data.error, /3 篇/);

  // 取消一篇后可以再设。
  assert.equal((await reviewer(root + "/posts/" + ids[0] + "/feature", {featured: false})).status, 200);
  assert.equal((await reviewer(root + "/posts/" + ids[3] + "/feature", {featured: true})).status, 200);
});

test("#306 圈子精选按圈子单独计数，圈主可以在本圈设置", async () => {
  const {env, reviewer, writer} = await setup();
  const created = await writer(root + "/circles", {name: "精选测试圈", description: "圈内交流。", visibility: "public"});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const circle = created.data.id;

  // 板块的 3 个名额先占满。
  for (let i = 1; i <= 3; i++) {
    const id = await publish(env, writer, "板块帖 " + i);
    assert.equal((await reviewer(root + "/posts/" + id + "/feature", {featured: true})).status, 200);
  }

  // 圈子帖单独计数：圈主（writer）可以在本圈设置精选，不受板块名额影响。
  const circlePost = await publish(env, writer, "圈内精选", {circle});
  const scoped = await writer(root + "/posts/" + circlePost + "/feature", {featured: true});
  assert.equal(scoped.status, 200, JSON.stringify(scoped.data));

  // 同一圈子第 4 篇才会被上限拦住。
  const ids = [circlePost];
  for (let i = 1; i <= 3; i++) ids.push(await publish(env, writer, "圈内帖 " + i, {circle}));
  for (const id of ids.slice(1, 3)) {
    assert.equal((await writer(root + "/posts/" + id + "/feature", {featured: true})).status, 200);
  }
  assert.equal((await reviewer(root + "/posts/" + ids[3] + "/feature", {featured: true})).status, 409);
});