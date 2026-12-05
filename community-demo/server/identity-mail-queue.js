import { memberKey, requireReviewer } from "./membership.js";
import { Problem, textField } from "./storage.js";

export const identityMailEnabled = env => env.COMMUNITY_IDENTITY_MAIL_ENABLED==="1";

async function reviewerKeys(env) {
  const ids=new Set((env.COMMUNITY_REVIEWERS_IDS || "").split(",").map(id=>id.trim().toLowerCase())
    .filter(id=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)));
  const hashes=await Promise.all([...ids].map(id=>memberKey(id,true)));
  return new Set(hashes);
}

const currentApplication = "a.id=e.application_id AND a.revision=e.revision AND a.status=e.kind";

// 「可选提醒」与「事务性通知」分开：审核待办提醒由收件人自己开关，补交/批准结果不受开关影响。
async function reminderRecipients(db, reviewers) {
  const [{results}]=await db.batch([db.prepare(
    "SELECT recipient FROM yimen_community.identity_mail_preferences WHERE reminders=false").bind()]);
  const off=new Set(results.map(row=>row.recipient));
  return new Set([...reviewers].filter(key=>!off.has(key)));
}

async function expandEvents(db, reviewers) {
  const [{results}]=await db.batch([db.prepare(`SELECT e.revision,e.kind,a.owner
    FROM identity_mail_events e LEFT JOIN identity_applications a ON ${currentApplication}
    WHERE e.expanded_at IS NULL ORDER BY e.created_at,e.revision LIMIT 12`)]);
  for (const event of results) {
    const recipients=!event.owner ? [] : event.kind==="pending"
      ? [...reviewers].filter(key=>key!==event.owner) : [event.owner];
    const statements=recipients.map(recipient=>db.prepare(`INSERT INTO identity_mail_deliveries(revision,recipient)
      SELECT e.revision,? FROM identity_mail_events e JOIN identity_applications a ON ${currentApplication}
      WHERE e.revision=? AND e.expanded_at IS NULL AND e.created_at>=now()-interval '2 days'
      ON CONFLICT(revision,recipient) DO NOTHING`).bind(recipient,event.revision));
    statements.push(db.prepare("UPDATE identity_mail_events SET expanded_at=now() WHERE revision=? AND expanded_at IS NULL")
      .bind(event.revision));
    await db.batch(statements);
  }
}

async function claimDelivery(db) {
  return db.prepare(`UPDATE identity_mail_deliveries SET state='sending',attempts=attempts+1,updated_at=now()
    WHERE id=(SELECT id FROM identity_mail_deliveries WHERE state='queued' AND attempts<3
      ORDER BY updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) AND state='queued'
    RETURNING id,recipient,(SELECT kind FROM identity_mail_events WHERE revision=identity_mail_deliveries.revision) AS kind,
      (SELECT application_id FROM identity_mail_events WHERE revision=identity_mail_deliveries.revision) AS "applicationId"`).first();
}

export async function runIdentityMail(db, env, send) {
  if (!identityMailEnabled(env)) return {enabled:false,processed:0,failed:0,unknown:0};
  const reviewers=await reviewerKeys(env);
  // 关掉提醒的审核员不再生成待办邮件；结果类邮件仍按事件发送。
  const reminded=await reminderRecipients(db,reviewers);
  await db.prepare(`UPDATE identity_mail_deliveries SET state='unknown',updated_at=now()
    WHERE state='sending' AND updated_at<now()-interval '2 minutes'`).run();
  await expandEvents(db,reminded);
  const groups=new Map();
  let processed=0, failed=0, unknown=0;
  for (;processed<8;processed++) {
    const delivery=await claimDelivery(db);
    if (!delivery) break;
    const allowed=delivery.kind!=="pending" || (reviewers.has(delivery.recipient) && reminded.has(delivery.recipient));
    const address=allowed ? await db.prepare("SELECT yimen_community.identity_mail_address(?) AS email").bind(delivery.id).first() : null;
    if (!address?.email) {
      await updateDeliveries(db,[delivery],"skipped");
      continue;
    }
    const key=delivery.kind==="pending" ? delivery.recipient+"\n"+address.email : delivery.id;
    if (!groups.has(key)) groups.set(key,{email:address.email,deliveries:[]});
    groups.get(key).deliveries.push(delivery);
  }
  for (const {email,deliveries} of groups.values()) {
    let state="unknown";
    try {
      const outcome=await send({...deliveries[0],applications:deliveries.map(item=>item.applicationId)},email);
      if (["submitted","failed","skipped"].includes(outcome)) state=outcome;
    } catch { /* A transport error does not establish whether the provider accepted the message. */ }
    if (state==="failed") failed+=deliveries.length;
    if (state==="unknown") unknown+=deliveries.length;
    await updateDeliveries(db,deliveries,state);
  }
  // failed 与 unknown 的数量交给调用方（发信脚本）决定退出码，定时任务才能告警。
  return {enabled:true,processed,failed,unknown};
}

function updateDeliveries(db, deliveries, state) {
  return db.batch(deliveries.map(({id})=>db.prepare(`UPDATE identity_mail_deliveries SET state=?,updated_at=now()
    WHERE id=? AND state='sending'`).bind(state,id)));
}

export async function viewIdentityMail(db, actor, applicationId) {
  requireReviewer(actor);
  const [{results:events},{results:items}]=await db.batch([
    db.prepare(`SELECT e.kind, e.expanded_at IS NULL AS waiting FROM identity_mail_events e
      JOIN identity_applications a ON ${currentApplication} WHERE e.application_id=?`).bind(applicationId),
    db.prepare(`SELECT d.id,e.kind,d.state,d.attempts,EXTRACT(EPOCH FROM d.updated_at)*1000 AS "updatedAt",
      (d.state='failed' AND d.attempts<3 AND e.created_at>=now()-interval '2 days'
        AND EXISTS (SELECT 1 FROM identity_applications a WHERE ${currentApplication})) AS retryable,
      (d.state='unknown' AND e.created_at>=now()-interval '2 days'
        AND EXISTS (SELECT 1 FROM identity_applications a WHERE ${currentApplication})) AS requeueable
      FROM identity_mail_deliveries d JOIN identity_mail_events e ON e.revision=d.revision
      WHERE e.application_id=? ORDER BY d.updated_at DESC,d.id DESC LIMIT 20`).bind(applicationId),
  ]);
  return {events,items};
}

export async function retryIdentityMail(db, actor, applicationId, data) {
  requireReviewer(actor);
  const delivery=textField(data,"deliveryId",40);
  const retried=await db.prepare(`UPDATE identity_mail_deliveries AS d SET state='queued',updated_at=now()
    WHERE id=? AND state='failed' AND attempts<3 AND EXISTS (
      SELECT 1 FROM identity_mail_events e JOIN identity_applications a ON ${currentApplication}
      WHERE e.revision=d.revision AND e.application_id=? AND e.created_at>=now()-interval '2 days'
    ) RETURNING id`).bind(delivery,applicationId).first();
  if (!retried) throw new Problem(409,"该邮件已处理、超过重试次数或申请已更新。");
  return viewIdentityMail(db,actor,applicationId);
}

// 「发送结果不明」没有自动出口：重试只收 failed，UNIQUE(revision,recipient) 又挡住重新建记录。
// 管理员在服务商核对结果后，可把 unknown 记录重新入队；重排会重置尝试次数，从而重新走完整的三次上限。
export async function requeueIdentityMail(db, actor, applicationId, data) {
  requireReviewer(actor);
  const delivery=textField(data,"deliveryId",40);
  const requeued=await db.prepare(`UPDATE identity_mail_deliveries AS d
    SET state='queued',attempts=0,updated_at=now()
    WHERE id=? AND state='unknown' AND EXISTS (
      SELECT 1 FROM identity_mail_events e JOIN identity_applications a ON ${currentApplication}
      WHERE e.revision=d.revision AND e.application_id=? AND e.created_at>=now()-interval '2 days'
    ) RETURNING id`).bind(delivery,applicationId).first();
  if (!requeued) throw new Problem(409,"只有「待核对发信结果」且仍在 2 天窗口内的记录可以核对后重排。");
  return viewIdentityMail(db,actor,applicationId);
}

// 收件人自己的开关：只影响「可选提醒」（审核待办邮件），身份审核结果类邮件不受影响。
// 没有记录时按开启处理，与迁移前的行为一致。
export async function viewMailPreference(db, actor) {
  const row=await db.prepare("SELECT reminders FROM yimen_community.identity_mail_preferences WHERE recipient=?")
    .bind(actor.id).first();
  return {reminders:row ? row.reminders !== false : true};
}

export async function setMailPreference(db, actor, data) {
  const reminders=data?.reminders;
  if (typeof reminders!=="boolean") throw new Problem(400,"请说明是否接收提醒邮件。");
  await db.prepare(`INSERT INTO yimen_community.identity_mail_preferences(recipient,reminders,updated_at)
    VALUES(?,?,now()) ON CONFLICT(recipient) DO UPDATE SET reminders=excluded.reminders,updated_at=now()`)
    .bind(actor.id,reminders).run();
  return {reminders};
}
