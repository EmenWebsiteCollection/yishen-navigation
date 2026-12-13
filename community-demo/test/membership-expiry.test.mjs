// #304 资格到期前提醒：状态机、快照暴露的 membership 字段，以及展示文案。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";
import { membershipStatus, membershipDuration } from "../server/membership.js";
import { expiryLabel, membershipLabel } from "../ui/membership-label.js";

const root = "/api/community";
const day = 86_400_000;

function client(env, name) {
  return async (path = root, body) => {
    const headers = new Headers({Origin: "https://community.test"});
    if (body !== undefined) headers.set("Content-Type", "application/json");
    // #288 起身份只认显式预览标记。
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
  const member = client(env, "writer");
  const {user} = (await member()).data;
  const issued = await reviewer(root + "/invite", {account: user.id});
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.equal((await member(root + "/verify", {code: issued.data.code})).status, 200);
  return {env, reviewer, member, owner: user.id};
}

const setMember = (env, owner, {verifiedAt, mentorGranted = 0}) =>
  env.DB.prepare("UPDATE pilot_members SET verified_at=?, mentor_granted=? WHERE owner=?")
    .bind(verifiedAt, mentorGranted, owner).run();

test("#304 资格状态机：未入会 / 停用 / 宗主 / 有效 / 已到期", async () => {
  const {env, owner} = await setup();
  const actor = {id: owner};
  const now = Date.now();

  assert.deepEqual(await membershipStatus(env.DB, {id: "never-joined"}), {state: "none"});

  await setMember(env, owner, {verifiedAt: null});
  assert.deepEqual(await membershipStatus(env.DB, actor), {state: "suspended"});

  await setMember(env, owner, {verifiedAt: now, mentorGranted: 1});
  assert.deepEqual(await membershipStatus(env.DB, actor), {state: "mentor"});

  await setMember(env, owner, {verifiedAt: now});
  const active = await membershipStatus(env.DB, actor);
  assert.equal(active.state, "active");
  assert.equal(active.expiresAt, now + membershipDuration);
  assert.equal(active.daysLeft, 30);

  // 到期前 7 天：daysLeft 按天向上取整，不会出现 0。
  await setMember(env, owner, {verifiedAt: now - (membershipDuration - 7 * day)});
  const soon = await membershipStatus(env.DB, actor);
  assert.equal(soon.state, "active");
  assert.equal(soon.daysLeft, 7);

  await setMember(env, owner, {verifiedAt: now - membershipDuration - day});
  const expired = await membershipStatus(env.DB, actor);
  assert.equal(expired.state, "expired");
  assert.equal(expired.daysLeft, 0);
});

test("#304 快照带出 membership，到期后仍返回原因且收回权限", async () => {
  const {env, member, owner} = await setup();

  const active = (await member()).data;
  assert.equal(active.membership.state, "active");
  assert.equal(active.user.admitted, true);
  assert.equal(active.membership.daysLeft, 30);

  // 30 天窗口里已经过了 23 天 → 剩 7 天，正好进入提醒区间。
  await setMember(env, owner, {verifiedAt: Date.now() - 23 * day});
  const soon = (await member()).data;
  assert.equal(soon.membership.state, "active");
  assert.ok(soon.membership.daysLeft <= 7, `剩余天数应进入提醒区间，实际 ${soon.membership.daysLeft}`);
  assert.ok(soon.membership.expiresAt > Date.now());

  await setMember(env, owner, {verifiedAt: Date.now() - membershipDuration - day});
  const expired = (await member()).data;
  assert.equal(expired.user.admitted, false);
  assert.equal(expired.membership.state, "expired");
  assert.ok(expired.membership.expiresAt < Date.now());
});

test("#304 续期申请：窗口内可提交，重复提交幂等，停用与宗主被拒", async () => {
  const {env, member, owner} = await setup();

  // 还没进入窗口（剩 30 天）→ 400。
  const early = await member(root + "/membership/renew", {});
  assert.equal(early.status, 400);
  assert.match(early.data.error, /续期窗口/);

  // 进入 7 天窗口。
  await setMember(env, owner, {verifiedAt: Date.now() - 24 * day});
  const first = await member(root + "/membership/renew", {reason: "要继续参加组会"});
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.renewal.state, "pending");

  const again = await member(root + "/membership/renew", {reason: "补充理由"});
  assert.equal(again.status, 200);
  const snapshot = (await member()).data;
  assert.equal(snapshot.membership.renewal.state, "pending");

  // 宗主资格与停用账号不能申请。
  await setMember(env, owner, {verifiedAt: Date.now(), mentorGranted: 1});
  assert.equal((await member(root + "/membership/renew", {})).status, 400);
  await setMember(env, owner, {verifiedAt: null});
  assert.equal((await member(root + "/membership/renew", {})).status, 403);
});

test("#304 审核台：续期队列可见，延长 30 天，拒绝留痕，已停用不可续期", async () => {
  const {env, reviewer, member, owner} = await setup();
  await setMember(env, owner, {verifiedAt: Date.now() - 25 * day});
  assert.equal((await member(root + "/membership/renew", {reason: "换课题组"})).status, 200);

  const queue = (await reviewer("/api/community/review")).data;
  assert.equal(queue.renewals.length, 1);
  assert.equal(queue.renewals[0].owner, owner);
  assert.equal(queue.renewals[0].reason, "换课题组");

  // 非审核员不能处理。
  assert.equal((await member(root + "/review/membership/" + owner, {action: "extend"})).status, 403);

  const extended = await reviewer(root + "/review/membership/" + owner, {action: "extend"});
  assert.equal(extended.status, 200, JSON.stringify(extended.data));
  assert.equal(extended.data.result, "extended");

  const after = (await member()).data;
  assert.equal(after.user.admitted, true);
  assert.equal(after.membership.state, "active");
  assert.equal(after.membership.daysLeft, 30);
  assert.equal(after.membership.renewal.state, "extended");

  // 同一条申请不能重复处理。
  assert.equal((await reviewer(root + "/review/membership/" + owner, {action: "extend"})).status, 409);

  // 拒绝路径。
  await setMember(env, owner, {verifiedAt: Date.now() - 26 * day});
  assert.equal((await member(root + "/membership/renew", {})).status, 200);
  const rejected = await reviewer(root + "/review/membership/" + owner, {action: "reject"});
  assert.equal(rejected.data.result, "rejected");
  assert.equal((await member()).data.membership.renewal.state, "rejected");

  // 停用的账号即使有申请也不能续期。
  assert.equal((await member(root + "/membership/renew", {})).status, 200);
  await setMember(env, owner, {verifiedAt: null});
  assert.equal((await reviewer(root + "/review/membership/" + owner, {action: "extend"})).status, 409);
});

test("#304 展示文案：到期日与剩余天数", () => {
  assert.equal(expiryLabel("not-a-date"), "");
  const date = new Date(2026, 11, 31, 12).getTime();
  assert.equal(expiryLabel(date), "12 月 31 日");
  assert.match(membershipLabel({state: "active", expiresAt: date, daysLeft: 5}), /资格到期 12 月 31 日（剩 5 天）/);
  assert.equal(membershipLabel({state: "mentor"}), "长期有效");
  assert.match(membershipLabel({state: "expired", expiresAt: date}), /资格已于 12 月 31 日 到期/);
  assert.equal(membershipLabel({state: "suspended"}), "资格已停用");
  assert.equal(membershipLabel(null), "已加入试点");
});
