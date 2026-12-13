// #195 学校与院系：资料字段、帖子带出作者学校、按学校筛选与搜索。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";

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
  const people = {};
  for (const name of ["alice", "bob"]) {
    const who = client(env, name);
    const {user} = (await who()).data;
    const issued = await reviewer(root + "/invite", {account: user.id});
    assert.equal((await who(root + "/verify", {code: issued.data.code})).status, 200);
    people[name] = who;
  }
  return {env, reviewer, ...people};
}

async function saveProfile(who, fields) {
  const current = (await who()).data.user.profile;
  return who(root + "/profile", {name: current.name, handle: current.handle, bio: current.bio ?? "", ...fields});
}

async function publish(who, title, body = "正文内容示例。") {
  const result = await who(root + "/posts", {type: "discussion", title, body, token: "sc-" + Math.random().toString(36).slice(2)});
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.id;
}

test("#195 资料可保存学校与院系，帖子带出作者学校", async () => {
  const {alice} = await setup();
  const saved = await saveProfile(alice, {school: "依门大学", department: "计算机学院"});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.school, "依门大学");
  assert.equal(saved.data.department, "计算机学院");

  const id = await publish(alice, "学校字段测试帖");
  const snapshot = (await alice()).data;
  assert.equal(snapshot.user.profile.school, "依门大学");
  const post = snapshot.posts.find(item => item.id === id);
  assert.equal(post.authorSchool, "依门大学");
});

test("#195 学校与院系的格式校验", async () => {
  const {alice} = await setup();
  assert.equal((await saveProfile(alice, {school: "校".repeat(61)})).status, 400);
  assert.equal((await saveProfile(alice, {school: "依门\u0007大学"})).status, 400);
  assert.equal((await saveProfile(alice, {department: "院".repeat(61)})).status, 400);
  // 院系可以留空。
  const cleared = await saveProfile(alice, {school: "依门大学", department: ""});
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.department, "");
});

test("#195 帖子列表可按学校筛选，搜索也能命中学校", async () => {
  const {alice, bob} = await setup();
  await saveProfile(alice, {school: "依门大学"});
  await saveProfile(bob, {school: "另一所大学"});
  const alicePost = await publish(alice, "依门大学的新生答疑");
  const bobPost = await publish(bob, "另一所大学的宿舍介绍");

  const filtered = (await alice(root + "/posts?view=all&school=" + encodeURIComponent("依门大学"))).data;
  assert.ok(filtered.posts.some(item => item.id === alicePost));
  assert.ok(!filtered.posts.some(item => item.id === bobPost));
  assert.ok(filtered.posts.every(item => item.authorSchool === "依门大学"));

  // 搜索命中作者学校：搜「另一所大学」应能找到 bob 的帖子。
  const searched = (await alice(root + "/posts?view=all&q=" + encodeURIComponent("另一所大学"))).data;
  assert.ok(searched.posts.some(item => item.id === bobPost));
});
