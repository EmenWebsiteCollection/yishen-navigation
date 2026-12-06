import { reportReasons } from "../shared/content.js";
import { discardAttachment } from "./attachments.js";
import { requireMember, requireReviewer } from "./membership.js";
import { moderationNotification, replyNotification } from "./notifications.js";
import { priorityReviewPrefix, riskReviewPrefix } from "./moderate.js";
import { parseStoredJson, Problem, publicReplies, readCursor, textField } from "./storage.js";

const parentIsPublic = `EXISTS (SELECT 1 FROM posts p WHERE p.id=replies.post AND p.decision='allow')
  AND (parent IS NULL OR parent IN (SELECT id FROM public_replies))`;
const reportIsPublic = `p.decision='allow' AND (f.reply='' OR f.reply IN
  (SELECT id FROM public_replies WHERE post=f.post))`;
const reportResolutionJoin = `LEFT JOIN moderation_events settled ON settled.id=(SELECT event.id
  FROM moderation_events event WHERE event.target=f.id AND event.action IN ('dismiss','report_hidden')
  ORDER BY event.date DESC,event.id DESC LIMIT 1)`;

const reviewPageSize = 100;
const reviewQueries = {
  pending: `SELECT id,id AS post,title,body,policy,reason,date,
    CASE WHEN reason LIKE ? THEN 0 ELSE 1 END AS priority FROM posts
    WHERE decision='review' AND owner IS DISTINCT FROM ?
    UNION ALL
    SELECT replies.id,replies.post,p.title,replies.body,NULL,replies.reason,replies.date,
      CASE WHEN replies.reason LIKE ? THEN 0 ELSE 1 END FROM replies
    JOIN posts p ON p.id=replies.post WHERE replies.decision='review' AND replies.owner IS DISTINCT FROM ? AND ${parentIsPublic}`,
  reports: `SELECT f.id,f.post,f.reply,f.reason,p.title,COALESCE(r.body,p.body) AS body,f.date FROM reports f
    JOIN posts p ON p.id=f.post LEFT JOIN replies r ON r.id=f.reply AND r.post=f.post
    WHERE f.closed=0 AND ${reportIsPublic}`,
  processed: `SELECT f.id,f.post,f.reply,f.reason,f.closed,p.title,COALESCE(r.body,p.body) AS body,
    COALESCE(settled.date,f.date) AS date,settled.action,settled.reason AS explanation,
    COALESCE(profile.display_name,substr(settled.actor,1,8)) AS operator,
    restored.date AS "restoredAt",restored.reason AS "restoreReason",
    COALESCE(restorer.display_name,substr(restored.actor,1,8)) AS "restoredBy",
    CASE WHEN (f.reply='' AND p.decision='hidden') OR (r.decision='hidden' AND p.decision='allow')
      THEN 1 ELSE 0 END AS restorable
    FROM reports f JOIN posts p ON p.id=f.post LEFT JOIN replies r ON r.id=f.reply AND r.post=f.post
    ${reportResolutionJoin} LEFT JOIN community_profiles profile ON profile.owner=settled.actor
    LEFT JOIN moderation_events restored ON restored.id=(SELECT event.id FROM moderation_events event
      WHERE event.target=COALESCE(NULLIF(f.reply,''),f.post) AND event.action='restore'
      ORDER BY event.date DESC,event.id DESC LIMIT 1)
    LEFT JOIN community_profiles restorer ON restorer.owner=restored.actor
    WHERE f.closed=1 OR NOT (${reportIsPublic})`,
};

export async function reviewQueue(db, actor, { kind = null, rawCursor = null } = {}) {
  requireReviewer(actor);
  if (kind !== null && !Object.hasOwn(reviewQueries,kind)) throw new Problem(400,"请选择有效的审核队列。");
  if (rawCursor !== null && (!kind || !rawCursor.startsWith(kind + ":"))) {
    throw new Problem(400,"列表位置已失效，请刷新后重试。");
  }
  let cursor = null;
  if (rawCursor !== null) {
    const value=rawCursor.slice(kind.length+1);
    const position=kind==="pending" ? value.match(/^([01]):(.*)$/s) : null;
    cursor=readCursor(kind==="pending" ? position?.[2] : value);
    if (!cursor) throw new Problem(400,"列表位置已失效，请刷新后重试。");
    if (position) cursor.unshift(Number(position[1]));
  }
  const kinds = kind ? [kind] : Object.keys(reviewQueries);
  const priorityPattern=priorityReviewPrefix+"%";
  const pages = await db.batch(kinds.map(queue => {
    const columns=queue==="pending" ? "priority,date,id" : "date,id";
    const newest=queue==="processed";
    const order=newest ? "date DESC,id DESC" : columns;
    const where=cursor ? `WHERE (${columns})${newest ? "<" : ">"}(${cursor.map(()=>"?").join(",")})` : "";
    const bindings=queue==="pending" ? [priorityPattern,actor.id,priorityPattern,actor.id] : [];
    return db.prepare(`${publicReplies}, queue AS (${reviewQueries[queue]})
      SELECT * FROM queue ${where} ORDER BY ${order} LIMIT ${reviewPageSize+1}`).bind(...bindings,...(cursor ?? []));
  }));
  const result = {cursors:{}};
  for (const [index,queue] of kinds.entries()) {
    const rows = pages[index].results;
    const page = rows.slice(0,reviewPageSize);
    const last = page.at(-1);
    result[queue] = queue === "pending" ? page.map(item => ({...item,policy:parseStoredJson(item.policy),
      level:item.priority===0 ? "priority" : item.reason.startsWith(riskReviewPrefix) ? "risk" : "legacy"})) : page;
    const prefix=queue==="pending" ? queue + ":" + last?.priority : queue;
    result.cursors[queue] = rows.length > reviewPageSize ? prefix + ":" + JSON.stringify([last.date,last.id]) : null;
  }
  return result;
}

async function changeDecision(db, actor, table, predicate, keys, decision, reason,
  { clearAttachment = false, post = null, reply = "", restore = false, notify = null } = {}) {
  const date = new Date().toISOString();
  // 流水编号先生成，下架时按它关闭同一事务里的相关举报（#237-15）。
  const event = crypto.randomUUID();
  const attachmentClause = clearAttachment ? ",attachment=NULL" : "";
  // 处置与流水使用同一个条件和事务。重试或他人已处理时不会写入重复流水。
  const [, result] = await db.batch([
    db.prepare(`${publicReplies} INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,id,?,?,?,? FROM ${table} WHERE ${predicate}`)
      .bind(event,actor.id,restore ? "restore" : decision,reason,date,...keys),
    db.prepare(`${publicReplies} UPDATE ${table} SET decision=?,reason=?,reviewed=1${attachmentClause},
      published=CASE WHEN ?='allow' THEN COALESCE(published,?) ELSE published END
      WHERE ${predicate} RETURNING id`).bind(decision,reason,decision,date,...keys),
    ...(post ? closeHiddenReports(db, actor, post, reply, event, reason, date) : []),
    // #303 通知与处置同一事务：流水没写入（重复点击、他人已处理）时通知也不会写入。
    ...(notify ? [notify(event, date)] : []),
  ]);
  if (!result.results.length) throw new Problem(409,"内容已处理或当前不可操作。");
  return {decision};
}

function closeHiddenReports(db, actor, post, reply, event, reason, date) {
  // 下架主帖覆盖整条讨论，下架回复只覆盖该回复和后续追问。
  const scope = reply ? `WITH RECURSIVE hidden_threads(id) AS (
    SELECT id FROM replies WHERE post=? AND id=?
    UNION SELECT r.id FROM replies r JOIN hidden_threads h ON r.parent=h.id WHERE r.post=?
  )` : "";
  const replyFilter = reply ? "AND reply IN (SELECT id FROM hidden_threads)" : "";
  return [
    db.prepare(`${scope} INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ? || ':' || id,id,?,'report_hidden',?,? FROM reports
      WHERE post=? AND closed=0 ${replyFilter} AND EXISTS (SELECT 1 FROM moderation_events WHERE id=?)`)
      .bind(...(reply ? [post,reply,post] : []),event,actor.id,reason,date,post,event),
    db.prepare(`UPDATE reports SET closed=1 WHERE post=? AND closed=0 AND EXISTS
      (SELECT 1 FROM moderation_events WHERE id=? || ':' || reports.id)`).bind(post,event),
  ];
}

export async function ownReports(db,actor) {
  await requireMember(db,actor);
  const [history] = await db.batch([db.prepare(`SELECT f.id,f.reason,f.date,f.closed,
    settled.action,settled.date AS "resolvedAt" FROM reports f ${reportResolutionJoin}
    WHERE f.reporter=? ORDER BY f.date DESC,f.id DESC LIMIT 100`).bind(actor.id)]);
  return {reports:history.results};
}

export async function reviewItem(db, actor, id, data) {
  requireReviewer(actor);
  if (!["allow","revise"].includes(data.verdict)) throw new Problem(400,"请选择审核结果。");
  const reply = id.startsWith("r-");
  const reason = data.verdict === "allow" ? "审核通过，已公开。" : textField(data,"reason",180);
  const guard = data.verdict === "allow" && reply ? " AND " + parentIsPublic : "";
  // #303 复核通过的回复此时才算公开，再通知帖子作者或上一条发言的作者。
  const notify = data.verdict === "allow" && reply ? (_event, date) => replyNotification(db,id,date) : null;
  return changeDecision(db,actor,reply ? "replies" : "posts",
    "id=? AND decision='review' AND owner IS DISTINCT FROM ?" + guard,[id,actor.id],data.verdict,reason,{notify});
}

// scope.circle：圈主或版主下架本圈内容时由 api.js 传入。写入条件里再核对一次角色，
// 处置与角色变动并发时，被撤销的版主不会写入成功。
export async function handleContent(db, actor, post, action, data, store = null, scope = {}) {
  if ((action === "hide" && !scope.circle) || action === "restore") requireReviewer(actor);
  if (action === "report") await requireMember(db,actor);
  const reply = data.replyId == null || data.replyId === "" ? "" : textField(data,"replyId",128);
  const table = reply ? "replies" : "posts";
  const match = reply ? "id=? AND post=?" : "id=?";
  const keys = reply ? [reply,post] : [post];
  const visibility = reply ? "id IN (SELECT id FROM public_replies)" : "decision='allow'";
  if (action === "withdraw") {
    const predicate = match + " AND owner=? AND decision IN ('allow','review','revise')";
    const withdrawKeys = [...keys,actor.id];
    // 先读出附件元数据：没有附件的内容撤回时不去动私有桶（#227）。
    const existing = store
      ? await db.prepare(`SELECT attachment FROM ${table} WHERE ${predicate}`).bind(...withdrawKeys).first()
      : null;
    const outcome = await changeDecision(db,actor,table,predicate,withdrawKeys,"withdrawn","作者已撤回。",{ clearAttachment: true });
    if (store && existing?.attachment) await discardAttachment(store, reply || post);
    return outcome;
  }
  if (action === "hide") {
    // 版务下架暂留私有桶对象与 attachment 元数据以支持复核与未来恢复，
    // 下载接口已按 decision='allow' 拒绝访问（返回 404）；
    // 同时自动关闭指向该帖（或其下全部回复）/ 该回复的未处理举报，避免陈旧举报残留（#237-15）。
    const reason = textField(data,"reason",180);
    const circleGuard = scope.circle ? ` AND EXISTS (SELECT 1 FROM posts sp JOIN circle_members sm ON sm.circle=sp.circle
      WHERE sp.id=? AND sp.circle=? AND sm.owner=? AND sm.role IN ('owner','moderator'))` : "";
    const guardKeys = scope.circle ? [post,scope.circle,actor.id] : [];
    return changeDecision(db,actor,table,match + " AND " + visibility + circleGuard,[...keys,...guardKeys],"hidden",reason,{post,reply,
      notify:event => moderationNotification(db,event,"hidden",table,post,reply)});
  }
  if (action === "restore") {
    const reason = textField(data,"reason",180);
    const publicParent = reply ? " AND " + parentIsPublic : "";
    return changeDecision(db,actor,table,match + " AND decision='hidden'" + publicParent,keys,"allow",reason,{restore:true,
      notify:event => moderationNotification(db,event,"restored",table,post,reply)});
  }
  if (typeof data.reason!=="string" || !Object.hasOwn(reportReasons,data.reason)) throw new Problem(400,"请选择举报原因。");
  const result = await db.prepare(`${publicReplies}
    INSERT INTO reports(id,post,reply,reporter,reason,date)
    SELECT ?,?,?,?,?,? FROM ${table} WHERE ${match} AND ${visibility} AND owner IS DISTINCT FROM ?
    ON CONFLICT(reporter,post,reply) DO NOTHING`)
    .bind(crypto.randomUUID(),post,reply,actor.id,data.reason,new Date().toISOString(),...keys,actor.id).run();
  if (!result.meta.changes) {
    const prior = await db.prepare("SELECT id,closed FROM reports WHERE reporter=? AND post=? AND reply=?").bind(actor.id,post,reply).first();
    if (!prior) throw new Problem(404,"内容当前不可举报。");
    return {reported:true,status:prior.closed ? "resolved" : "pending"};
  }
  return {reported:true,status:"pending"};
}

export async function dismissReport(db, actor, id) {
  requireReviewer(actor);
  const [, result] = await db.batch([
    db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,id,?,'dismiss','已处理举报',? FROM reports WHERE id=? AND closed=0`)
      .bind(crypto.randomUUID(),actor.id,new Date().toISOString(),id),
    db.prepare("UPDATE reports SET closed=1 WHERE id=? AND closed=0 RETURNING id").bind(id),
  ]);
  if (!result.results.length) throw new Problem(409,"举报已处理或不存在。");
  return {dismissed:true};
}
