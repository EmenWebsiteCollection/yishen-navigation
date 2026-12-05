import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";
import { orderAnswers } from "../ui/answerSort.js";

const root = "/api/community";
const endpoint = root + "/posts";

function client(env, name) {
  return async (path = root, body) => {
    const headers = new Headers({Origin:"https://community.test"});
    if (name) {
      headers.set("oai-authenticated-user-id", name);
      headers.set("oai-authenticated-user-email", name + "@example.test");
    }
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const response = await api(new Request("https://community.test" + path, {method:body === undefined ? "GET" : "POST",
      headers, body:body === undefined ? undefined : JSON.stringify(body)}), env);
    return {status:response.status, data:await response.json()};
  };
}

async function enroll(reviewer, member) {
  const {user} = (await member()).data;
  const issued = await reviewer(root + "/invite", {account:user.id});
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.deepEqual((await member(root + "/verify", {code:issued.data.code})).data, {verified:true});
}

async function setup() {
  const env = {DB:database(), COMMUNITY_REVIEWERS:"operator@example.test"};
  const reviewer = client(env, "operator");
  const [asker, first, second, third] = ["asker", "first", "second", "third"].map(name => client(env, name));
  for (const member of [asker, first, second, third]) await enroll(reviewer, member);
  const question = (await asker(endpoint, {type:"question", title:"选课怎么排", body:"大一下学期选课怎么安排？", token:"q"})).data.id;
  const path = endpoint + "/" + question;
  const answer = async (member, body, token, parent) =>
    (await member(path + "/replies", {body, token, ...(parent ? {parent} : {})})).data.id;
  const early = await answer(first, "先看培养方案。", "a1");
  const late = await answer(second, "参考学长的课表。", "a2");
  const latest = await answer(third, "问问辅导员。", "a3");
  const vote = (member, reply, helpful = true) => member(path + "/replies/" + reply + "/helpful", {helpful});
  const thread = async member => (await member(path)).data.post;
  return {env, reviewer, asker, first, second, third, question, path, early, late, latest, answer, vote, thread};
}

const answerOf = (post, id) => post.replies.find(reply => reply.id === id);

test("#305 两位成员各点一次有用计数为 2，再点取消，重复提交不多计", async () => {
  const {asker, first, third, late, vote, thread} = await setup();
  assert.deepEqual((await vote(asker, late)).data, {helpful:true, helpfulCount:1});
  assert.deepEqual((await vote(first, late)).data, {helpful:true, helpfulCount:2});
  assert.deepEqual((await vote(first, late)).data, {helpful:true, helpfulCount:2});
  const seen = answerOf(await thread(first), late);
  assert.equal(seen.helpfulCount, 2);
  assert.equal(seen.markedHelpful, true);
  assert.equal(answerOf(await thread(third), late).markedHelpful, false);
  assert.deepEqual((await vote(first, late, false)).data, {helpful:false, helpfulCount:1});
  assert.deepEqual((await vote(first, late, false)).data, {helpful:false, helpfulCount:1});
  assert.equal(answerOf(await thread(first), late).markedHelpful, false);
  assert.equal(answerOf(await thread(asker), late).helpfulCount, 1);
  // 快照里的帖子也带同样的计数。
  const snapshotPost = (await asker()).data.posts.find(post => post.replies.some(reply => reply.id === late));
  assert.equal(answerOf(snapshotPost, late).helpfulCount, 1);
});

test("#305 不能给自己的回答点有用，非成员、游客和看不到的回答都被拒绝", async () => {
  const {env, reviewer, first, second, early, late, path, answer, vote, asker} = await setup();
  const own = await vote(first, early);
  assert.equal(own.status, 403);
  assert.match(own.data.error, /自己的回答/);
  assert.equal((await vote(client(env), late)).status, 401);
  const outsider = client(env, "outsider");
  await outsider();
  assert.equal((await vote(outsider, late)).status, 403);
  assert.equal((await first(path + "/replies/" + late + "/helpful", {helpful:"yes"})).status, 400);
  assert.equal((await vote(first, "r-missing")).status, 404);
  assert.equal((await first(endpoint + "/p-missing/replies/" + late + "/helpful", {helpful:true})).status, 404);
  // 追问不是回答，不能点有用。
  const followup = await answer(asker, "培养方案在哪里看？", "f1", early);
  assert.equal((await vote(second, followup)).status, 404);
  // 讨论帖的回复没有「有用」。
  const discussion = (await first(endpoint, {type:"discussion", title:"周末活动", body:"周末一起去图书馆？", token:"d"})).data.id;
  const comment = (await second(endpoint + "/" + discussion + "/replies", {body:"好呀。", token:"dr"})).data.id;
  assert.equal((await first(endpoint + "/" + discussion + "/replies/" + comment + "/helpful", {helpful:true})).status, 400);
  // 回答属于别的帖子时按不存在处理。
  const other = (await first(endpoint, {type:"question", title:"宿舍怎么分", body:"新生宿舍怎么分配？", token:"q2"})).data.id;
  assert.equal((await second(endpoint + "/" + other + "/replies/" + late + "/helpful", {helpful:true})).status, 404);
  // 帖子下架后，原来看得到的成员直接调用接口也会被拒绝。
  assert.equal((await reviewer(path + "/hide", {reason:"经核对需下架。"})).status, 200);
  assert.equal((await vote(second, early)).status, 404);
});

test("#305 回答撤回或被下架后不再计数，恢复后票数保留", async () => {
  const {reviewer, asker, first, second, third, early, late, path, vote, thread} = await setup();
  await vote(asker, late);
  await vote(third, late);
  await vote(second, early);
  assert.equal((await second(path + "/withdraw", {replyId:late})).status, 200);
  const afterWithdraw = await thread(asker);
  assert.equal(answerOf(afterWithdraw, late), undefined);
  assert.equal((await vote(first, late)).status, 404);
  assert.equal((await reviewer(path + "/hide", {reason:"经核对需下架。", replyId:early})).status, 200);
  assert.equal(answerOf(await thread(asker), early), undefined);
  assert.equal((await vote(third, early)).status, 404);
  // 取消也走同样的资格：看不到的回答无法改动票。
  assert.equal((await vote(second, early, false)).status, 404);
  assert.equal((await reviewer(path + "/restore", {reason:"复核后恢复。", replyId:early})).status, 200);
  assert.equal(answerOf(await thread(asker), early).helpfulCount, 1);
});

test("#305 有用数排序：已采纳始终在最前，再按有用数，数量相同按发布时间", async () => {
  const {asker, first, second, third, early, late, latest, path, vote, thread} = await setup();
  await vote(asker, latest);
  await vote(first, latest);
  await vote(asker, late);
  const groups = post => post.replies.filter(reply => !reply.parent).map(root => ({root, followups:[]}));
  let post = await thread(second);
  assert.deepEqual(orderAnswers(groups(post), post.accepted).map(group => group.root.id), [latest, late, early]);
  assert.deepEqual(orderAnswers(groups(post), post.accepted, "time").map(group => group.root.id), [early, late, latest]);
  assert.equal((await asker(path + "/accept", {replyId:early})).status, 200);
  post = await thread(third);
  assert.deepEqual(orderAnswers(groups(post), post.accepted).map(group => group.root.id), [early, latest, late]);
  assert.deepEqual(orderAnswers(groups(post), post.accepted, "time").map(group => group.root.id), [early, late, latest]);
});

test("#305 排序函数不改动传入的回答列表", () => {
  const groups = [
    {root:{id:"a", helpfulCount:0}, followups:[]},
    {root:{id:"b", helpfulCount:3}, followups:[]},
    {root:{id:"c"}, followups:[]},
  ];
  assert.deepEqual(orderAnswers(groups, "c").map(group => group.root.id), ["c", "b", "a"]);
  assert.deepEqual(groups.map(group => group.root.id), ["a", "b", "c"]);
});
