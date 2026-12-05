import { inspectAttachment } from "./attachments.js";
import { resolveInvitationAccount } from "./account-numbers.js";
import { codeDuration, membership, membershipCutoff, requireReviewer } from "./membership.js";
import { parseStoredJson, Problem, textField } from "./storage.js";

export const evidenceLimit = 2 * 1024 * 1024;
const fields = `id,group_name AS "groupName",group_nickname AS "groupNickname",uid,
  join_code AS "joinCode",status,evidence_count AS "evidenceCount",note,revision,updated_at AS "updatedAt"`;
const affected = "owner=? AND id=? AND revision=?";
const decision = {
  changes: "identity_changes_requested", reject: "identity_rejected",
  approve: "identity_approved", revoke: "identity_revoked",
};
const nextStatus = {changes:"changes",reject:"rejected",approve:"approved",revoke:"revoked"};
const resubmittable = new Set(["changes","rejected","revoked"]);

export function identityGroups(env) {
  if (env.COMMUNITY_AUTH !== "supabase" && env.YIMEN_PREVIEW_ACCOUNTS !== "1") return [];
  return [...new Set((env.COMMUNITY_IDENTITY_GROUPS || "").split(/[,，]/)
    .map(group => group.trim()).filter(Boolean))];
}

async function ownApplication(db, actor) {
  return db.prepare(`SELECT ${fields} FROM identity_applications WHERE owner=?`).bind(actor.id).first();
}

function readInvitation(db, owner) {
  return db.prepare(`SELECT application_invite AS "applicationInvite",code_expires AS "expiresAt",
    verified_at AS "verifiedAt",mentor_granted AS "mentorGranted" FROM pilot_members WHERE owner=?`).bind(owner).first();
}

function waitingInvitation(row, id) {
  if (row?.applicationInvite !== id) return "revoked";
  if (row.verifiedAt != null) return "used";
  if (row.expiresAt <= 0) return "revoked";
  return row.expiresAt > Date.now() ? "available" : "expired";
}

export async function identityStatus(db, actor) {
  const application = await ownApplication(db,actor);
  if (!application || application.status !== "approved") return {application};
  const row = await readInvitation(db,actor.id);
  const invite = await membership(db,actor) ? "accepted" : waitingInvitation(row,application.id);
  return {application:{...application,invite,expiresAt:Number(row?.expiresAt || 0)}};
}

function encodeImage(bytes) {
  let binary = "";
  for (let first = 0; first < bytes.length; first += 16384) {
    binary += String.fromCharCode(...bytes.subarray(first,first+16384));
  }
  return btoa(binary);
}

async function prepareEvidence(files) {
  if (files.length < 1 || files.length > 2) throw new Problem(400,"请上传 1 到 2 张群内截图。");
  return Promise.all(files.map(async file => {
    if (!(file instanceof File) || !/\.(png|jpe?g)$/i.test(file.name)) {
      throw new Problem(415,"请上传 PNG 或 JPG 截图。");
    }
    if (file.size > evidenceLimit) throw new Problem(413,"每张认证截图最多 2 MB。");
    await inspectAttachment(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {type:/\.png$/i.test(file.name) ? "image/png" : "image/jpeg",data:encodeImage(bytes)};
  }));
}

export async function submitIdentity(db, actor, groups, form, numbers) {
  if (await membership(db,actor)) throw new Problem(409,"当前账号已加入试点。");
  const previous = await ownApplication(db,actor);
  if (previous?.status === "pending") return {application:previous};
  if (previous && (!resubmittable.has(previous.status) || previous.revision !== form.get("revision"))) {
    throw new Problem(409,"申请状态已变化，请刷新后再试。");
  }
  const groupName = textField({value:form.get("groupName")},"value",100);
  if (!groups.includes(groupName)) throw new Problem(400,"请选择可核验的依门群。");
  const groupNickname = textField({value:form.get("groupNickname")},"value",64);
  const evidence = await prepareEvidence(form.getAll("evidence"));
  const id = previous?.id ?? crypto.randomUUID();
  const revision = crypto.randomUUID();
  const updated = await db.prepare(`INSERT INTO identity_applications
    (id,owner,group_name,group_nickname,uid,join_code,status,evidence,evidence_count,revision,updated_at)
    VALUES(?,?,?,?,?,?,'pending',?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET group_name=excluded.group_name,group_nickname=excluded.group_nickname,
      uid=excluded.uid,join_code=excluded.join_code,status='pending',evidence=excluded.evidence,
      evidence_count=excluded.evidence_count,note='',revision=excluded.revision,updated_at=excluded.updated_at
    WHERE identity_applications.revision=? AND identity_applications.status IN ('changes','rejected','revoked')
    RETURNING ${fields}`).bind(id,actor.id,groupName,groupNickname,numbers?.uid ?? null,numbers?.joinCode ?? null,
      JSON.stringify(evidence),evidence.length,revision,new Date().toISOString(),previous?.revision ?? null).first();
  if (updated) return {application:updated};
  const current = await ownApplication(db,actor);
  if (current?.status === "pending") return {application:current};
  throw new Problem(409,"申请状态已变化，请刷新后再试。");
}

export async function identityQueue(db, actor, recent = false) {
  requireReviewer(actor);
  const order = recent ? "WHERE status<>'pending' ORDER BY updated_at DESC,id DESC"
    : "WHERE status='pending' ORDER BY updated_at,id";
  const {results} = await db.prepare(`SELECT ${fields} FROM identity_applications ${order} LIMIT 31`).all();
  return {items:results.slice(0,30), hasMore:results.length>30};
}

export async function findIdentity(db, actor, id) {
  requireReviewer(actor);
  const row = await db.prepare(`SELECT ${fields},owner FROM identity_applications WHERE id=?`).bind(id).first();
  if (!row) throw new Problem(404,"没有找到这份申请。");
  const {owner,...application}=row;
  if (!["approved","revoked"].includes(application.status)) return {application};
  const invite = await readInvitation(db,owner);
  const deliveryStatus = application.status==="revoked" ? "revoked"
    : invite?.applicationInvite!==id && (invite?.mentorGranted || invite?.verifiedAt > membershipCutoff()) ? "already-member"
      : waitingInvitation(invite,id);
  const [{results:history}] = await db.batch([db.prepare(`SELECT action,reason,date FROM moderation_events
    WHERE target=? AND action IN ('identity_invite_offered','identity_invite_renewed','identity_invite_accepted','identity_revoked')
    ORDER BY date DESC,id DESC LIMIT 20`).bind(id)]);
  return {application,delivery:{channel:"inbox",status:deliveryStatus,expiresAt:Number(invite?.expiresAt || 0),history}};
}

export async function lookupIdentity(db, actor, data, env) {
  requireReviewer(actor);
  const owner = await resolveInvitationAccount(db,env,data);
  const application = await db.prepare(`SELECT ${fields} FROM identity_applications WHERE owner=?`).bind(owner).first();
  if (!application) throw new Problem(404,"这个账号暂无身份申请。");
  return {application};
}

export async function identityEvidence(db, actor, id, index) {
  const row = await db.prepare(`SELECT evidence FROM identity_applications WHERE id=? AND (owner=? OR ?=1)`)
    .bind(id,actor.id,actor.reviewer ? 1 : 0).first();
  const image = parseStoredJson(row?.evidence)?.[index];
  if (!image || !["image/png","image/jpeg"].includes(image.type)) throw new Problem(404,"认证截图不可查看。");
  return new Response(Uint8Array.from(atob(image.data), character => character.charCodeAt(0)),{headers:{
    "Content-Type":image.type, "Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin", "X-Content-Type-Options":"nosniff",
  }});
}

export async function reviewIdentity(db, actor, id, data) {
  requireReviewer(actor);
  const action = data.action;
  if (action!=="retry-invite" && !Object.hasOwn(decision,action)) throw new Problem(400,"请选择核验操作。");
  const expected = textField(data,"revision",40);
  const applicant = await db.prepare("SELECT owner,status FROM identity_applications WHERE id=?").bind(id).first();
  if (!applicant) throw new Problem(404,"没有找到这份申请。");
  if (applicant.owner === actor.id) throw new Problem(403,"请由其他审核员处理你的申请。");
  if (action==="retry-invite") {
    await changeIdentityInvitation(db,{owner:applicant.owner,id,actor,renew:true,revision:expected});
    const current=await findIdentity(db,actor,id);
    if (current.application.revision!==expected || current.delivery?.status!=="available") {
      throw new Problem(409,"当前邀请无法重发，请刷新后核对状态。");
    }
    return current;
  }
  const from = action === "revoke" ? "approved" : "pending";
  if (action === "approve" && applicant.status === "approved") return findIdentity(db,actor,id);
  if (applicant.status !== from) throw new Problem(409,"申请状态已变化，请刷新后再试。");
  const note = action === "approve" ? "" : textField(data,"note",180);
  const revision = crypto.randomUUID(), now = Date.now(), date = new Date(now).toISOString();
  const next = nextStatus[action], keepEvidence = next === "changes";
  const key = [applicant.owner,id,revision];
  const applies = `EXISTS (SELECT 1 FROM identity_applications WHERE ${affected})`;
  const statements = [
    db.prepare(`UPDATE identity_applications SET status=?,note=?,revision=?,updated_at=?,
      evidence=CASE WHEN ?=1 THEN evidence ELSE NULL END,
      evidence_count=CASE WHEN ?=1 THEN evidence_count ELSE 0 END
      WHERE ${affected} AND status=? RETURNING ${fields}`)
      .bind(next,note,revision,date,keepEvidence?1:0,keepEvidence?1:0,applicant.owner,id,expected,from),
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,?,?,?,?,? WHERE ${applies}`).bind(crypto.randomUUID(),id,actor.id,decision[action],note,date,...key),
  ];
  if (action === "approve") {
    statements.push(db.prepare(`INSERT INTO pilot_members(owner,verifier,code_expires,application_invite)
      SELECT ?,?,?,? WHERE ${applies}
      ON CONFLICT(owner) DO UPDATE SET application_invite=excluded.application_invite,
        verifier=excluded.verifier,verified_at=NULL,
        code_hash=CASE WHEN pilot_members.code_expires>? THEN pilot_members.code_hash ELSE NULL END,
        code_expires=CASE WHEN pilot_members.code_hash IS NOT NULL AND pilot_members.code_expires>?
          THEN pilot_members.code_expires ELSE excluded.code_expires END,attempts=0
      WHERE pilot_members.verified_at IS NULL OR
        (pilot_members.mentor_granted=0 AND pilot_members.verified_at<=?)`)
      .bind(applicant.owner,actor.id,now+codeDuration,id,...key,now,now,membershipCutoff()));
    statements.push(db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,?,?,'identity_invite_offered','审批通过后发放站内邀请',?
      WHERE ${applies} AND EXISTS (
        SELECT 1 FROM pilot_members WHERE owner=? AND application_invite=? AND verified_at IS NULL
      )`).bind(crypto.randomUUID(),id,actor.id,date,...key,applicant.owner,id));
  }
  if (action === "revoke") {
    statements.push(db.prepare(`UPDATE pilot_members SET application_invite=NULL,code_hash=NULL,code_expires=0
      WHERE owner=? AND application_invite=? AND verified_at IS NULL AND ${applies}`)
      .bind(applicant.owner,id,...key));
  }
  const [result] = await db.batch(statements);
  if (result.results.length) return action==="approve" || action==="revoke"
    ? findIdentity(db,actor,id) : {application:result.results[0]};
  const current = await findIdentity(db,actor,id);
  if (action === "approve" && current.application.status === "approved") return current;
  throw new Problem(409,"申请状态已变化，请刷新后再试。");
}

async function changeIdentityInvitation(db,{owner,id,actor,renew,revision}) {
  const now = Date.now();
  const update = renew ? "code_expires=?,code_hash=NULL,attempts=0" : "verified_at=?,code_hash=NULL,attempts=0";
  const expiry = renew ? "code_expires>0 AND code_expires<=?" : "code_expires>?";
  const matchingRevision = revision ? " AND revision=?" : "";
  const eligible = `owner=? AND application_invite=? AND verified_at IS NULL AND ${expiry}
    AND EXISTS (SELECT 1 FROM identity_applications WHERE owner=? AND id=? AND status='approved'${matchingRevision})`;
  const keys = [owner,id,now,owner,id,...(revision ? [revision] : [])];
  const action = renew ? "identity_invite_renewed" : "identity_invite_accepted";
  const reason = revision ? "审核员重新发放站内邀请" : renew ? "申请人重新领取站内邀请" : "申请人接受站内邀请";
  const [,changed] = await db.batch([
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,?,?,?,?,? FROM pilot_members WHERE ${eligible}`)
      .bind(crypto.randomUUID(),id,actor.id,action,reason,new Date(now).toISOString(),...keys),
    db.prepare(`UPDATE pilot_members SET ${update} WHERE ${eligible} RETURNING owner`)
      .bind(renew ? now+codeDuration : now,...keys),
  ]);
  return changed.results.length>0;
}

export async function useIdentityInvitation(db, actor, id, renew) {
  const changed = await changeIdentityInvitation(db,{owner:actor.id,id,actor,renew});
  const current = await identityStatus(db,actor);
  if (!changed && (current.application?.id !== id ||
      current.application?.invite !== (renew ? "available" : "accepted"))) {
    throw new Problem(409,"这份邀请已失效或不属于当前账号，请查看申请状态。");
  }
  return current;
}
