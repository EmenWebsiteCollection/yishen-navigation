import { confirmedOtpContact } from "../../shared/account-otp.js";
import { activeMember, memberBindings, membershipCutoff, requireMember } from "./membership.js";
import { Problem } from "./storage.js";

const publicActivity = "p.decision='allow' AND p.type='activity' AND p.circle IS NULL";
const pageSize=20;

// 名额只统计仍在有效期内的成员。账号被停用（verified_at 置空）或邀请过期后，
// 报名行原样保留，本人恢复资格后依旧有效，但不再继续占用名额。
const seatedCount = `(SELECT COUNT(*) FROM activity_registrations r WHERE r.activity=a.post
  AND EXISTS (SELECT 1 FROM pilot_members m WHERE m.owner=r.owner AND m.verified_at IS NOT NULL
    AND (m.mentor_granted=1 OR m.verified_at>?)))`;

export function activityPhoneVerified(env, actor, user) {
  // 判据与主站「账号安全」一致：auth.users.phone 规范化后非空且 phone_confirmed_at 已写入，
  // 该字段由依门验证码绑定接口（phone_confirm）写入，见 shared/account-otp.js。
  if (env.COMMUNITY_AUTH==="supabase") return Boolean(confirmedOtpContact(user,"phone"));
  return env.YIMEN_PREVIEW_ACCOUNTS==="1" && (env.COMMUNITY_PREVIEW_PHONE_OWNERS || "").split(",").includes(actor.id);
}

export function activityFields(data, phoneVerified) {
  if (!phoneVerified) throw new Problem(403,"请先前往依门主站验证手机号。");
  if (data.circle) throw new Problem(400,"本阶段活动开放给全社区成员。");
  const {startsAt,capacity}=data;
  const time=typeof startsAt==="string" ? Date.parse(startsAt) : NaN;
  if (!Number.isFinite(time) || startsAt.length!==24 || new Date(time).toISOString()!==startsAt || time<=Date.now()) {
    throw new Problem(400,"请选择尚未开始的活动时间。");
  }
  if (!Number.isInteger(capacity) || capacity<1 || capacity>500) throw new Problem(400,"报名名额请填写 1 到 500 的整数。");
  return {startsAt,capacity};
}

// 列表和详情只公开仍然有效的活动；计数与「我是否报名」走同一份口径。
function activityQuery(db,actor,condition,keys,limit) {
  return db.prepare(`SELECT a.post AS id,a.starts_at AS "startsAt",a.capacity,p.title,substr(p.body,1,140) AS excerpt,
    ${seatedCount} AS registered,
    EXISTS (SELECT 1 FROM activity_registrations r WHERE r.activity=a.post AND r.owner=?) AS "myRegistration"
    FROM activities a JOIN posts p ON p.id=a.post WHERE ${publicActivity} ${condition}
    ORDER BY a.starts_at DESC,a.post DESC LIMIT ?`).bind(membershipCutoff(),actor.id,...keys,limit);
}

// 报名前的诊断查询：不过滤公开状态，用来区分「已撤回」「已开始」「名额已满」。
function activityState(db,actor,id) {
  return db.prepare(`SELECT a.post AS id,a.starts_at AS "startsAt",a.capacity,p.decision,p.type,p.circle,
    ${seatedCount} AS registered,
    EXISTS (SELECT 1 FROM activity_registrations r WHERE r.activity=a.post AND r.owner=?) AS "myRegistration"
    FROM activities a JOIN posts p ON p.id=a.post WHERE a.post=?`).bind(membershipCutoff(),actor.id,id);
}

function activityView(row,verified,at=new Date().toISOString()) {
  return {...row,registered:Number(row.registered),myRegistration:Boolean(row.myRegistration),
    started:row.startsAt<=at,phoneVerified:verified};
}

export async function activitiesPage(db,actor,verified,rawCursor) {
  let cursor=null;
  if (rawCursor) {
    try {cursor=JSON.parse(rawCursor);} catch { /* Checked below. */ }
    if (!Array.isArray(cursor) || cursor.length!==2 ||
      !cursor.every(value=>typeof value==="string" && value.length<=128)) throw new Problem(400,"活动列表位置无效。");
  }
  const condition=cursor ? "AND (a.starts_at,a.post)<(?,?)" : "";
  const [{results}]=await db.batch([activityQuery(db,actor,condition,cursor ?? [],pageSize+1)]);
  const rows=results.slice(0,pageSize), last=rows.at(-1);
  return {items:rows.map(row=>activityView(row,verified)),phoneVerified:verified,
    cursor:results.length>pageSize ? JSON.stringify([last.startsAt,last.id]) : null};
}

export async function readActivity(db,actor,id,verified) {
  const row=await activityQuery(db,actor,"AND a.post=?",[id],1).first();
  if (!row) throw new Problem(404,"该活动暂不可查看。");
  return activityView(row,verified);
}

// 同一事务内先取活动行锁，再按当时的有效人数写入：D1 的 batch 与 Postgres 事务都按语句顺序
// 串行执行，`UPDATE activities` 的行锁把跨请求的两个批次也排成先后，所以「计数 → 写入」之间
// 不会被另一个报名插进来，PK(activity,owner) 与 ON CONFLICT 只用来兜重复提交。
export const activityLock = (db,id) => db.prepare("UPDATE activities SET capacity=capacity WHERE post=?").bind(id);

export function registrationMutation(db,actor,id,registered,at) {
  const eligible=`SELECT a.post FROM activities a JOIN posts p ON p.id=a.post
    WHERE a.post=? AND a.starts_at>? AND ${publicActivity} AND ${activeMember}`;
  return registered
    ? db.prepare(`INSERT INTO activity_registrations(activity,owner)
        SELECT a.post,? FROM activities a WHERE a.post IN (${eligible})
          AND ${seatedCount}<a.capacity
        ON CONFLICT(activity,owner) DO NOTHING`)
        .bind(actor.id,id,at,...memberBindings(actor),membershipCutoff())
    : db.prepare(`DELETE FROM activity_registrations WHERE owner=? AND activity IN (${eligible})`)
        .bind(actor.id,id,at,...memberBindings(actor));
}

export async function changeActivityRegistration(db,actor,id,data,verified) {
  if (typeof data.registered!=="boolean") throw new Problem(400,"请选择报名或取消报名。");
  if (data.registered && !verified) throw new Problem(403,"请先前往依门主站验证手机号。");
  const at=new Date().toISOString();
  const [, state, ,snapshot]=await db.batch([
    activityLock(db,id),activityState(db,actor,id),registrationMutation(db,actor,id,data.registered,at),
    activityQuery(db,actor,"AND a.post=?",[id],1),
  ]);
  const current=state.results[0];
  if (!current) throw new Problem(404,"该活动暂不可查看。");
  // 按状态给出不同提示：撤回、改成非公开帖、已开始和名额已满不是同一件事。
  if (current.decision!=="allow") throw new Problem(409,"活动已撤回或已下架，无法报名或取消。");
  if (current.type!=="activity" || current.circle!==null) throw new Problem(409,"这份帖子已不是全社区的公开活动。");
  if (current.startsAt<=at) {
    throw new Problem(409,data.registered ? "活动已开始，报名已结束。" : "活动已开始，不能再取消报名。");
  }
  if (!snapshot.results.length) throw new Problem(404,"该活动暂不可查看。");
  const result=activityView(snapshot.results[0],verified,at);
  if (result.myRegistration===data.registered) return result;
  await requireMember(db,actor);
  // 预检通过后仍没写入，只可能是同一瞬间的另一次报名先占满名额，或本人的报名状态刚被改动。
  if (data.registered) throw new Problem(409,"活动名额已满。");
  throw new Problem(409,"报名状态刚刚变化，请刷新后重试。");
}
