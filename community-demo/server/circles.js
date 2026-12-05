// #226 圈子成员与版主范围。
// - 公开圈：所有试点成员可读可发，加入后才计入成员；行为与改动前一致。
// - 私密圈：只有成员能读到圈子和圈内帖子、回复、附件，也只有成员能发帖。
// - 圈主（owner）和版主（moderator）只能处置本圈的帖子；全站审核员（reviewer）权限不变。
// - 移出或退出后立即生效：所有读写都按当前成员表实时判断，不缓存成员身份。
import { activeMember, memberBindings } from "./membership.js";
import { Problem, textField } from "./storage.js";

export const circleRoles = ["owner","moderator","member"];
export const circleVisibilities = ["public","private"];
const managers = new Set(["owner","moderator"]);

export async function circleRole(db, actor, circle) {
  if (!circle) return null;
  const row = await db.prepare("SELECT role FROM circle_members WHERE circle=? AND owner=?").bind(circle,actor.id).first();
  return row?.role ?? null;
}

// 版务范围：全站审核员可以处置任何帖子；圈主和版主只能处置本圈帖子，跨圈或不属于圈子的帖子一律拒绝。
export async function moderationScope(db, actor, post) {
  if (actor.reviewer) return "global";
  if (managers.has(await circleRole(db,actor,post.circle))) return "circle";
  return null;
}

async function loadCircle(db, id) {
  const circle = await db.prepare("SELECT id,owner,visibility FROM circles WHERE id=?").bind(id).first();
  if (!circle) throw new Problem(404,"圈子不存在。");
  return circle;
}

// 管理权限：全站审核员视同圈主（预设圈子没有圈主）；版主只能管理普通成员。
async function managerRole(db, actor, circle) {
  if (actor.reviewer) return "owner";
  const role = await circleRole(db,actor,circle.id);
  if (!managers.has(role)) throw new Problem(403,"只有圈主或版主能管理本圈成员。");
  return role;
}

function logEvent(db, actor, circle, account, action, reason, date) {
  return db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date) VALUES(?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(),circle + ":" + account,actor.id,action,reason,date);
}

async function targetAccount(db, data) {
  const profile = textField(data,"profile",64);
  const row = await db.prepare("SELECT owner FROM community_profiles WHERE public_id=?").bind(profile).first();
  if (!row) throw new Problem(404,"找不到这位成员。");
  return row.owner;
}

export async function joinCircle(db, actor, id) {
  const circle = await loadCircle(db,id);
  const existing = await circleRole(db,actor,circle.id);
  if (existing) return {circle:circle.id,role:existing};
  if (circle.visibility !== "public") throw new Problem(404,"圈子不存在。");
  const date = new Date().toISOString();
  const [joined] = await db.batch([
    db.prepare(`INSERT INTO circle_members(circle,owner,role,joined_at)
      SELECT ?,?,'member',? WHERE ${activeMember} AND EXISTS (SELECT 1 FROM circles WHERE id=? AND visibility='public')
      ON CONFLICT(circle,owner) DO NOTHING RETURNING role`).bind(circle.id,actor.id,date,...memberBindings(actor),circle.id),
  ]);
  if (!joined.results.length) {
    const role = await circleRole(db,actor,circle.id);
    if (role) return {circle:circle.id,role};
    throw new Problem(409,"圈子状态已变化，请刷新后再试。");
  }
  return {circle:circle.id,role:"member"};
}

export async function leaveCircle(db, actor, id) {
  const circle = await loadCircle(db,id);
  const role = await circleRole(db,actor,circle.id);
  if (!role) return {circle:circle.id,role:null};
  if (role === "owner") throw new Problem(409,"圈主不能直接退出，请先联系审核员交接圈子。");
  const date = new Date().toISOString();
  await db.batch([
    logEvent(db,actor,circle.id,actor.id,"circle_member_left","退出圈子",date),
    db.prepare("DELETE FROM circle_members WHERE circle=? AND owner=? AND role<>'owner'").bind(circle.id,actor.id),
  ]);
  return {circle:circle.id,role:null};
}

export async function manageCircle(db, actor, id, data) {
  const circle = await loadCircle(db,id);
  const manager = await managerRole(db,actor,circle);
  const date = new Date().toISOString();
  if (data.action === "visibility") {
    if (manager !== "owner") throw new Problem(403,"只有圈主能设置圈子是否公开。");
    if (!circleVisibilities.includes(data.visibility)) throw new Problem(400,"请选择公开或私密。");
    await db.batch([
      logEvent(db,actor,circle.id,"",data.visibility === "private" ? "circle_made_private" : "circle_made_public",
        data.visibility === "private" ? "设为私密圈" : "设为公开圈",date),
      db.prepare("UPDATE circles SET visibility=? WHERE id=?").bind(data.visibility,circle.id),
    ]);
    return {circle:circle.id,visibility:data.visibility};
  }
  const account = await targetAccount(db,data);
  const current = await circleRole(db,{id:account},circle.id);
  if (data.action === "add") {
    if (current) return {circle:circle.id,role:current};
    const [added] = await db.batch([
      db.prepare(`INSERT INTO circle_members(circle,owner,role,joined_at)
        SELECT ?,?,'member',? WHERE EXISTS (SELECT 1 FROM pilot_members WHERE owner=? AND verified_at IS NOT NULL)
        ON CONFLICT(circle,owner) DO NOTHING RETURNING role`).bind(circle.id,account,date,account),
    ]);
    if (!added.results.length) throw new Problem(409,"这位同学还没有有效的试点资格。");
    await logEvent(db,actor,circle.id,account,"circle_member_added","加入圈子",date).run();
    return {circle:circle.id,role:"member"};
  }
  if (data.action === "remove") {
    if (!current) return {circle:circle.id,role:null};
    if (current === "owner") throw new Problem(403,"不能移出圈主。");
    if (current === "moderator" && manager !== "owner") throw new Problem(403,"版主只能移出普通成员。");
    const removed = "circle=? AND owner=? AND role=?";
    await db.batch([
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
        SELECT ?,?,?,'circle_member_removed','移出圈子',? WHERE EXISTS (SELECT 1 FROM circle_members WHERE ${removed})`)
        .bind(crypto.randomUUID(),circle.id + ":" + account,actor.id,date,circle.id,account,current),
      db.prepare(`DELETE FROM circle_members WHERE ${removed}`).bind(circle.id,account,current),
    ]);
    return {circle:circle.id,role:null};
  }
  if (data.action === "role") {
    if (manager !== "owner") throw new Problem(403,"只有圈主能任免版主。");
    if (!["moderator","member"].includes(data.role)) throw new Problem(400,"请选择版主或普通成员。");
    if (!current) throw new Problem(404,"这位同学还不是本圈成员。");
    if (current === "owner") throw new Problem(403,"不能更改圈主的角色。");
    if (current === data.role) return {circle:circle.id,role:current};
    await db.batch([
      logEvent(db,actor,circle.id,account,"circle_role_changed",current + " → " + data.role,date),
      db.prepare("UPDATE circle_members SET role=? WHERE circle=? AND owner=? AND role=?")
        .bind(data.role,circle.id,account,current),
    ]);
    return {circle:circle.id,role:data.role};
  }
  throw new Problem(400,"请选择圈子管理操作。");
}

export async function circleMembers(db, actor, id) {
  const circle = await loadCircle(db,id);
  const role = actor.reviewer ? "owner" : await circleRole(db,actor,circle.id);
  if (!role) throw new Problem(404,"圈子不存在。");
  const [members] = await db.batch([db.prepare(`SELECT p.public_id AS profile,p.display_name AS name,m.role,m.joined_at AS "joinedAt"
    FROM circle_members m LEFT JOIN community_profiles p ON p.owner=m.owner
    WHERE m.circle=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END,m.joined_at,m.owner`).bind(circle.id)]);
  return {circle:circle.id,visibility:circle.visibility,members:members.results};
}
