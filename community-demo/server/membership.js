import { Problem, textField } from "./storage.js";
import { accountNumbersEnabled, resolveInvitationAccount } from "./account-numbers.js";

export const codeDuration = 7 * 86400_000;
const membershipDuration = 30 * 86400_000;
export const membershipCutoff = () => Date.now() - membershipDuration;
const membershipWindow = `pilot_members.verified_at IS NOT NULL AND
  (CASE WHEN pilot_members.mentor_granted=1 THEN ?=1 ELSE pilot_members.verified_at>? END)`;
export const activeMember = `EXISTS (SELECT 1 FROM pilot_members WHERE owner=? AND ${membershipWindow})`;
export const memberBindings = actor => [actor.id, actor.pilotMentor ? 1 : 0, membershipCutoff()];
const recordedGrant = "owner=? AND mentor_granted=1 AND verified_at IS NOT NULL";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const staffList = (env, field) => (env[field] || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);

async function digest(value) {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(result));
}

const memberKey = (id, navigation) => digest((navigation ? "yimen-campus/supabase/" : "yimen-campus/") + id);

function dedicatedMentorId(env) {
  if (env.COMMUNITY_AUTH !== "supabase") {
    return env.YIMEN_PREVIEW_ACCOUNTS === "1" ? env.COMMUNITY_PREVIEW_MENTOR_ID : undefined;
  }
  const ids = staffList(env, "COMMUNITY_MENTORS_IDS");
  return ids.length === 1 && uuid.test(ids[0]) ? ids[0] : undefined;
}

async function pilotMentorOwner(env) {
  const id = dedicatedMentorId(env);
  return id ? memberKey(id, env.COMMUNITY_AUTH === "supabase") : null;
}

export async function identity(request, env, navigationUser) {
  const navigation = env.COMMUNITY_AUTH === "supabase";
  const id = navigation ? navigationUser?.id?.toLowerCase() : request.headers.get("oai-authenticated-user-id");
  const staffKey = navigation ? id : request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (!id || !staffKey) return null;
  const key = await memberKey(id, navigation);
  const listed = group => {
    const field = "COMMUNITY_" + group + (navigation ? "_IDS" : "");
    return staffList(env, field).includes(staffKey);
  };
  const role = listed("MENTORS") ? "mentor" : listed("DEVELOPERS") ? "dev" : "member";
  return {id:key, name:"同学·" + key.slice(0,8), role, reviewer:listed("REVIEWERS"),
    pilotMentor:role === "mentor" && id === dedicatedMentorId(env)};
}

export async function membership(db, actor) {
  return db.prepare(`SELECT verified_at AS "verifiedAt" FROM pilot_members WHERE owner=? AND ${membershipWindow}`)
    .bind(...memberBindings(actor)).first();
}

export async function mentorPilotStatus(db, env) {
  const owner = await pilotMentorOwner(env);
  if (!owner) return null;
  return Boolean(await db.prepare(`SELECT owner FROM pilot_members WHERE ${recordedGrant}`).bind(owner).first());
}

export function requireReviewer(actor) {
  if (!actor?.reviewer) throw new Problem(403, "仅限审核人员。");
}

export async function requireMember(db, actor) {
  if (!await membership(db, actor)) throw new Problem(403, "兑换试点邀请后可进入社区。");
}

async function openMentorPilot(db, actor, account) {
  if (account === actor.id) throw new Problem(403, "请由另一位审核员开通宗主试点资格。");
  const now = new Date();
  await db.batch([
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,?,?, 'mentor_pilot_granted',?,? WHERE NOT EXISTS (SELECT 1 FROM pilot_members WHERE ${recordedGrant})`)
      .bind(crypto.randomUUID(),account,actor.id,"预开通宗主试点资格",now.toISOString(),account),
    db.prepare(`INSERT INTO pilot_members(owner,verifier,code_expires,verified_at,mentor_granted)
      VALUES(?,?,0,?,1) ON CONFLICT(owner) DO UPDATE SET verifier=excluded.verifier,
      code_hash=NULL,code_expires=0,attempts=0,verified_at=excluded.verified_at,mentor_granted=1,application_invite=NULL
      WHERE pilot_members.mentor_granted=0 OR pilot_members.verified_at IS NULL`)
      .bind(account,actor.id,now.getTime()),
  ]);
  return {mentorAccess:true};
}

export async function issueCode(db, actor, data, env) {
  requireReviewer(actor);
  const mentorAction = data.action === "open-mentor" || data.action === "stop-mentor";
  const account = mentorAction ? await pilotMentorOwner(env) : await resolveInvitationAccount(db,env,data);
  if (!account) throw new Problem(409, "请先由负责人配置唯一的宗主账号。");
  if (data.action === "status" && accountNumbersEnabled(env)) {
    const record = await db.prepare(`SELECT verified_at AS "verifiedAt",mentor_granted AS "mentorGranted",
      code_expires AS "expiresAt",code_hash IS NOT NULL AS "hasCode",application_invite AS "applicationInvite"
      FROM pilot_members WHERE owner=?`).bind(account).first();
    if (!record) return {status:"available"};
    if (record.verifiedAt != null && (record.mentorGranted ? account === await pilotMentorOwner(env) : record.verifiedAt > membershipCutoff())) {
      return {status:"member",mentor:Boolean(record.mentorGranted)};
    }
    if (record.applicationInvite && record.verifiedAt == null) {
      return {status:"application",expiresAt:Number(record.expiresAt)};
    }
    if (record.hasCode && record.expiresAt > Date.now()) return {status:"pending",expiresAt:Number(record.expiresAt)};
    return {status:"inactive"};
  }
  if (data.action === "open-mentor") return openMentorPilot(db, actor, account);
  if (data.action === "revoke") {
    const changed = await db.prepare(`UPDATE pilot_members SET code_hash=NULL,code_expires=0,application_invite=NULL
      WHERE owner=? AND (code_hash IS NOT NULL OR application_invite IS NOT NULL)
        AND verified_at IS NULL RETURNING owner`).bind(account).first();
    if (!changed) throw new Problem(409,"当前没有待兑换邀请。");
    return {revoked:true};
  }
  if (data.action === "suspend" || data.action === "stop-mentor") {
    const expiry = membershipCutoff();
    const [,changed] = await db.batch([
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
        SELECT ?,?,?, 'membership_suspended',?,? WHERE ${activeMember}`)
        .bind(crypto.randomUUID(),account,actor.id,"停用试点资格",new Date().toISOString(),account,1,expiry),
      db.prepare(`UPDATE pilot_members SET verified_at=NULL,code_hash=NULL,code_expires=0,attempts=0,mentor_granted=0,application_invite=NULL
        WHERE owner=? AND ${membershipWindow} RETURNING owner`).bind(account,1,expiry),
    ]);
    if (mentorAction) return {mentorAccess:false};
    if (!changed.results.length) throw new Problem(409,"这个账号当前没有有效的试点资格。");
    return account === await pilotMentorOwner(env) ? {suspended:true,mentorAccess:false} : {suspended:true};
  }
  if (data.action != null && data.action !== "issue") throw new Problem(400, "请选择邀请操作。");
  if (account === actor.id) throw new Problem(403, "请由另一位审核员核验你的账号。");
  const now = Date.now();
  const code = hex(crypto.getRandomValues(new Uint8Array(8))).toUpperCase();
  const codeHash = await digest(account + ":" + code);
  const issued = await db.prepare(`INSERT INTO pilot_members(owner,verifier,code_hash,code_expires)
    VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
      verifier=excluded.verifier,code_hash=excluded.code_hash,code_expires=excluded.code_expires,
      attempts=0,verified_at=NULL,application_invite=NULL
    WHERE NOT (${membershipWindow})
      AND (pilot_members.application_invite IS NULL OR pilot_members.verified_at IS NOT NULL)
      AND pilot_members.code_expires<=? RETURNING owner`)
    .bind(account,actor.id,codeHash,now + codeDuration,1,membershipCutoff(),now + codeDuration - 60_000).first();
  if (!issued) throw new Problem(409, "该账号已加入，或刚发过邀请，请稍后重试。");
  return {code, expiresAt:now + codeDuration};
}

export async function confirmCode(db, actor, data) {
  const code = textField(data, "code", 24).replace(/[ -]/g, "").toUpperCase();
  if (!/^[A-F0-9]{16}$/.test(code)) throw new Problem(400, "请填入收到的 16 位邀请码。");
  const codeHash = await digest(actor.id + ":" + code);
  const now = Date.now();
  const updated = await db.prepare(`UPDATE pilot_members SET
    code_hash=CASE WHEN code_hash=? OR attempts>=4 THEN NULL ELSE code_hash END,
    attempts=attempts+1,verified_at=CASE WHEN code_hash=? THEN CAST(? AS bigint) ELSE NULL END
    WHERE owner=? AND code_hash IS NOT NULL AND code_expires>? RETURNING verified_at`)
    .bind(codeHash,codeHash,now,actor.id,now).first();
  if (!updated?.verified_at) {
    const invite = await db.prepare(`SELECT code_expires AS "expiresAt",attempts,code_hash IS NOT NULL AS "activeCode"
      FROM pilot_members WHERE owner=?`).bind(actor.id).first();
    if (invite?.expiresAt > 0 && invite.expiresAt <= now) throw new Problem(422,"邀请已过期，请联系审核员换发邀请。");
    if (invite?.attempts >= 5 && !invite.activeCode) throw new Problem(422,"邀请码尝试次数已用完，请联系审核员换发邀请。");
    if (!invite?.activeCode) throw new Problem(422,"此账号没有待兑换的邀请，请核对登录账号或联系审核员。");
    throw new Problem(422,"邀请码与当前账号不匹配，请核对后重试。");
  }
  return {verified:true};
}
