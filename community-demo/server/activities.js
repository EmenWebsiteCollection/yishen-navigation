import { normalizeOtpContact } from "../../shared/account-otp.js";
import { activeMember, memberBindings, requireMember } from "./membership.js";
import { Problem } from "./storage.js";

const publicActivity = "p.decision='allow' AND p.type='activity' AND p.circle IS NULL";
const pageSize=20;

export function activityPhoneVerified(env, actor, user) {
  if (env.COMMUNITY_AUTH==="supabase") {
    return Boolean(Number.isFinite(Date.parse(user?.phone_confirmed_at)) && normalizeOtpContact("phone",user.phone));
  }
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

function activityQuery(db,actor,condition,keys,limit) {
  return db.prepare(`SELECT a.post AS id,a.starts_at AS "startsAt",a.capacity,p.title,substr(p.body,1,140) AS excerpt,
    (SELECT COUNT(*) FROM activity_registrations r WHERE r.activity=a.post) AS registered,
    EXISTS (SELECT 1 FROM activity_registrations r WHERE r.activity=a.post AND r.owner=?) AS "myRegistration"
    FROM activities a JOIN posts p ON p.id=a.post WHERE ${publicActivity} ${condition}
    ORDER BY a.starts_at DESC,a.post DESC LIMIT ?`).bind(actor.id,...keys,limit);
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

export async function changeActivityRegistration(db,actor,id,data,verified) {
  if (typeof data.registered!=="boolean") throw new Problem(400,"请选择报名或取消报名。");
  if (data.registered && !verified) throw new Problem(403,"请先前往依门主站验证手机号。");
  const at=new Date().toISOString(), keys=[id,at,...memberBindings(actor)];
  const eligible=`SELECT a.post FROM activities a JOIN posts p ON p.id=a.post
    WHERE a.post=? AND a.starts_at>? AND ${publicActivity} AND ${activeMember}`;
  const mutation=data.registered
    ? db.prepare(`INSERT INTO activity_registrations(activity,owner)
        SELECT a.post,? FROM activities a WHERE a.post IN (${eligible})
          AND (SELECT COUNT(*) FROM activity_registrations r WHERE r.activity=a.post)<a.capacity
        ON CONFLICT(activity,owner) DO NOTHING`).bind(actor.id,...keys)
    : db.prepare(`DELETE FROM activity_registrations WHERE owner=? AND activity IN (${eligible})`).bind(actor.id,...keys);
  const [, ,snapshot]=await db.batch([
    // Lock the event before counting or changing its registrations.
    db.prepare("UPDATE activities SET capacity=capacity WHERE post=?").bind(id),
    mutation,activityQuery(db,actor,"AND a.post=?",[id],1),
  ]);
  if (!snapshot.results.length) throw new Problem(404,"该活动暂不可查看。");
  const result=activityView(snapshot.results[0],verified,at);
  if (result.myRegistration===data.registered) return result;
  await requireMember(db,actor);
  if (result.started) throw new Problem(409,"活动已开始，报名已结束。");
  throw new Problem(409,"活动名额已满。");
}
