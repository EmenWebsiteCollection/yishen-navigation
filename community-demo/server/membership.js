import { Problem, textField } from "./storage.js";
import { accountNumbersEnabled, resolveInvitationAccount } from "./account-numbers.js";

export const codeDuration = 7 * 86400_000;
export const membershipDuration = 30 * 86400_000;
export const membershipCutoff = () => Date.now() - membershipDuration;
// 资格状态：只给界面显示到期日与续期提示用，不参与权限判定（判定仍走 membershipWindow / activeMember）。
// 返回 {state, expiresAt?, daysLeft?}，state 取值 none / suspended / mentor / expired / active。
export async function membershipStatus(db, actor, now = Date.now()) {
  if (!actor) return {state:"none"};
  const row = await db.prepare(`SELECT verified_at AS "verifiedAt", mentor_granted AS "mentorGranted"
    FROM pilot_members WHERE owner=?`).bind(actor.id).first();
  if (!row) return {state:"none"};
  if (row.verifiedAt == null) return {state:"suspended"};
  if (Number(row.mentorGranted) === 1) return {state:"mentor"};
  const verifiedAt = Number(row.verifiedAt);
  const expiresAt = verifiedAt + membershipDuration;
  if (expiresAt <= now) return {state:"expired", expiresAt, daysLeft:0};
  return {state:"active", expiresAt, daysLeft:Math.max(1, Math.ceil((expiresAt - now) / 86400_000))};
}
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

export const memberKey = (id, navigation) => digest((navigation ? "yimen-campus/supabase/" : "yimen-campus/") + id);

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

// 预览身份只接受本机预览代码显式构造、并带 preview:true 标记的对象。
// 没有标记的对象一律当访客：请求头、请求体或会话派生的对象误传到第三个参数时不会静默变成成员或审核员。
const isMarkedPreview = value => value != null && typeof value === "object" && value.preview === true;

export async function identity(env, navigationUser, previewUser) {
  const navigation = env.COMMUNITY_AUTH === "supabase";
  if (!navigation && !isMarkedPreview(previewUser)) return null;
  const user = navigation ? navigationUser : previewUser;
  if (!user || typeof user.id!=="string" || navigation && (user.is_anonymous || !uuid.test(user.id.toLowerCase()))) return null;
  const id = navigation ? user.id.toLowerCase() : user.id;
  const staffKey = navigation ? id : typeof user.email==="string" ? user.email.trim().toLowerCase() : "";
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
  return manageInvitation(db,actor,account,data.action,env);
}

async function invitationHistory(db,account) {
  const [history] = await db.batch([db.prepare(`SELECT e.id,e.action,e.date,
    COALESCE(p.display_name,substr(e.actor,1,8)) AS operator
    FROM moderation_events e LEFT JOIN community_profiles p ON p.owner=e.actor
    WHERE e.target=? AND e.action IN ('invite_issued','invite_revoked','membership_suspended','mentor_pilot_granted')
    ORDER BY e.date DESC,e.id DESC LIMIT 5`).bind(account)]);
  return history.results;
}

export async function batchInvitations(db,actor,data,env,spend) {
  requireReviewer(actor);
  if (!accountNumbersEnabled(env)) throw new Problem(404,"批量操作需要先启用账号编号。");
  const {action,accounts} = data;
  if (!["status","issue","revoke"].includes(action)) throw new Problem(400,"请选择批量邀请操作。");
  if (!Array.isArray(accounts) || !accounts.length || accounts.length > 10) {
    throw new Problem(400,"一次请输入 1 到 10 个账号编号。");
  }
  const targets = accounts.map(account=>textField({account},"account",80));
  const seen = new Set(), results = [];
  if (action === "status") await spend();
  for (const [index,input] of targets.entries()) {
    try {
      if (action !== "status") await spend();
      const account = await resolveInvitationAccount(db,env,{account:input});
      if (seen.has(account)) throw new Problem(409,"这组编号已指向本批次中的同一个账号。");
      seen.add(account);
      const result = await manageInvitation(db,actor,account,action,env,true);
      const history = action === "status" ? await invitationHistory(db,account) : undefined;
      results.push({account:input,ok:true,...result,history});
    } catch (error) {
      const status = error instanceof Problem ? error.status : 503;
      if (status === 503) console.error("Community invitation batch interrupted",error.name);
      results.push({account:input,ok:false,status,message:status === 503 ? "处理暂时中断，请重新查询状态。" : error.message});
      if (status === 429 || status === 503) {
        results.push(...targets.slice(index+1).map(account=>({account,ok:false,status,message:"本批已停止，这一项未执行。"})));
        break;
      }
    }
  }
  return {results};
}

async function manageInvitation(db,actor,account,action,env,onlyUnissued=false) {
  const mentorAction = action === "open-mentor" || action === "stop-mentor";
  if (action === "status" && accountNumbersEnabled(env)) {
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
  if (action === "open-mentor") return openMentorPilot(db, actor, account);
  if (action === "revoke") {
    const pending = "owner=? AND (code_hash IS NOT NULL OR application_invite IS NOT NULL) AND verified_at IS NULL";
    const [,changed] = await db.batch([
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
        SELECT ?,owner,?,'invite_revoked','撤销未用邀请',? FROM pilot_members WHERE ${pending}`)
        .bind(crypto.randomUUID(),actor.id,new Date().toISOString(),account),
      db.prepare(`UPDATE pilot_members SET code_hash=NULL,code_expires=0,application_invite=NULL
        WHERE ${pending} RETURNING owner`).bind(account),
    ]);
    if (!changed.results.length) throw new Problem(409,"当前没有待兑换邀请。");
    return {revoked:true};
  }
  if (action === "suspend" || action === "stop-mentor") {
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
  if (action != null && action !== "issue") throw new Problem(400, "请选择邀请操作。");
  if (account === actor.id) throw new Problem(403, "请由另一位审核员核验你的账号。");
  const now = Date.now();
  const code = hex(crypto.getRandomValues(new Uint8Array(8))).toUpperCase();
  const codeHash = await digest(account + ":" + code);
  const issue = db.prepare(`INSERT INTO pilot_members(owner,verifier,code_hash,code_expires)
    VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
      verifier=excluded.verifier,code_hash=excluded.code_hash,code_expires=excluded.code_expires,
      attempts=0,verified_at=NULL,application_invite=NULL
    WHERE NOT (${membershipWindow})
      AND (pilot_members.application_invite IS NULL OR pilot_members.verified_at IS NOT NULL)
      AND pilot_members.code_expires<=?
      AND (?=0 OR pilot_members.code_hash IS NULL OR pilot_members.code_expires<=?) RETURNING owner`)
    .bind(account,actor.id,codeHash,now + codeDuration,1,membershipCutoff(),now + codeDuration - 60_000,onlyUnissued ? 1 : 0,now);
  const [issued] = await db.batch([
    issue,
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,owner,?,'invite_issued','发放账号绑定邀请',? FROM pilot_members WHERE owner=? AND code_hash=?`)
      .bind(crypto.randomUUID(),actor.id,new Date(now).toISOString(),account,codeHash),
  ]);
  if (!issued.results.length) throw new Problem(409, onlyUnissued
    ? "该账号已有资格或待兑换邀请，请重新查询。" : "该账号已加入，或刚发过邀请，请稍后重试。");
  return {code, expiresAt:now + codeDuration};
}

export async function confirmCode(db, actor, data) {
  const code = textField(data, "code", 24).replace(/[ -]/g, "").toUpperCase();
  if (!/^[A-F0-9]{16}$/.test(code)) throw new Problem(400, "请填入收到的 16 位邀请码。");
  const codeHash = await digest(actor.id + ":" + code);
  const now = Date.now();
  const activeCode = "owner=? AND code_hash IS NOT NULL AND code_expires>?";
  // 审批前发出的邀请码在审批后兑换时，同一事务内记一次站内邀请已领取（#212）。
  const [,accepted] = await db.batch([
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,application_invite,owner,'identity_invite_accepted','申请人使用原邀请链接加入',?
      FROM pilot_members WHERE ${activeCode} AND code_hash=? AND application_invite IS NOT NULL`)
      .bind(crypto.randomUUID(),new Date(now).toISOString(),actor.id,now,codeHash),
    db.prepare(`UPDATE pilot_members SET
      code_hash=CASE WHEN code_hash=? OR attempts>=4 THEN NULL ELSE code_hash END,
      attempts=attempts+1,verified_at=CASE WHEN code_hash=? THEN CAST(? AS bigint) ELSE NULL END
      WHERE ${activeCode} RETURNING verified_at`).bind(codeHash,codeHash,now,actor.id,now),
  ]);
  if (!accepted.results[0]?.verified_at) {
    const invite = await db.prepare(`SELECT code_expires AS "expiresAt",attempts,code_hash IS NOT NULL AS "activeCode"
      FROM pilot_members WHERE owner=?`).bind(actor.id).first();
    if (invite?.expiresAt > 0 && invite.expiresAt <= now) throw new Problem(422,"邀请已过期，请联系审核员换发邀请。");
    if (invite?.attempts >= 5 && !invite.activeCode) throw new Problem(422,"邀请码尝试次数已用完，请联系审核员换发邀请。");
    if (!invite?.activeCode) throw new Problem(422,"此账号没有待兑换的邀请，请核对登录账号或联系审核员。");
    throw new Problem(422,"邀请码与当前账号不匹配，请核对后重试。");
  }
  return {verified:true};
}

// #304 续期：到期前 7 天开放申请，审核员在审核台一键延长 30 天或拒绝。
export const renewalWindowDays = 7;

export async function renewalStatus(db, owner) {
  const row = await db.prepare(`SELECT result, requested_at AS "requestedAt" FROM membership_renewals WHERE owner=?`)
    .bind(owner).first();
  return row ? {state: row.result ?? "pending", requestedAt: row.requestedAt} : null;
}

export async function requestRenewal(db, actor, data = {}) {
  const row = await db.prepare(`SELECT verified_at AS "verifiedAt", mentor_granted AS "mentorGranted"
    FROM pilot_members WHERE owner=?`).bind(actor.id).first();
  if (!row) throw new Problem(403, "当前账号没有试点记录，无法申请续期。");
  if (row.verifiedAt == null) throw new Problem(403, "资格已停用，无法通过续期恢复，请联系站务。");
  if (Number(row.mentorGranted) === 1) throw new Problem(400, "宗主资格长期有效，不需要续期。");
  const expiresAt = Number(row.verifiedAt) + membershipDuration;
  if (expiresAt > Date.now() + renewalWindowDays * 86400_000) {
    throw new Problem(400, "还没进入续期窗口，到期前 7 天内才能申请。");
  }
  const reason = typeof data.reason === "string" ? data.reason.trim().slice(0, 200) : "";
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO membership_renewals(owner,reason,requested_at,result,handled_at,handled_by)
    VALUES (?,?,?,NULL,NULL,NULL)
    ON CONFLICT(owner) DO UPDATE SET reason=excluded.reason, requested_at=excluded.requested_at,
      result=NULL, handled_at=NULL, handled_by=NULL`).bind(actor.id, reason, now).run();
  return {renewal: {state: "pending", requestedAt: now}};
}

export async function renewalQueue(db) {
  const [{results}] = await db.batch([db.prepare(`SELECT r.owner, r.reason, r.requested_at AS "requestedAt",
    p.verified_at AS "verifiedAt", c.display_name AS "name"
    FROM membership_renewals r
    LEFT JOIN pilot_members p ON p.owner=r.owner
    LEFT JOIN community_profiles c ON c.owner=r.owner
    WHERE r.result IS NULL ORDER BY r.requested_at`).bind()]);
  return {items: results.map(item => ({...item,
    expiresAt: item.verifiedAt == null ? null : Number(item.verifiedAt) + membershipDuration}))};
}

export async function decideRenewal(db, actor, owner, data = {}) {
  const extend = data.action !== "reject";
  const pending = await db.prepare("SELECT owner FROM membership_renewals WHERE owner=? AND result IS NULL").bind(owner).first();
  if (!pending) throw new Problem(409, "这条续期申请已经处理过了。");
  const row = await db.prepare(`SELECT verified_at AS "verifiedAt" FROM pilot_members WHERE owner=?`).bind(owner).first();
  if (!row || row.verifiedAt == null) throw new Problem(409, "该账号已停用，无法续期。");
  const now = new Date().toISOString();
  const statements = [];
  if (extend) {
    statements.push(db.prepare("UPDATE pilot_members SET verified_at=? WHERE owner=? AND verified_at IS NOT NULL")
      .bind(Date.now(), owner));
  }
  statements.push(db.prepare("UPDATE membership_renewals SET result=?, handled_at=?, handled_by=? WHERE owner=?")
    .bind(extend ? "extended" : "rejected", now, actor.id, owner));
  statements.push(db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date) VALUES (?,?,?,?,?,?)`)
    .bind("rn-" + crypto.randomUUID(), "renewal:" + owner, actor.id, extend ? "renewal_extended" : "renewal_rejected", "", now));
  await db.batch(statements);
  return {result: extend ? "extended" : "rejected"};
}
