import { reportReasons } from "../shared/content.js";
import { discardAttachment } from "./attachments.js";
import { requireMember, requireReviewer } from "./membership.js";
import { priorityReviewPrefix, riskReviewPrefix } from "./moderate.js";
import { parseStoredJson, Problem, publicReplies, readCursor, textField } from "./storage.js";

const parentIsPublic = `EXISTS (SELECT 1 FROM posts p WHERE p.id=replies.post AND p.decision='allow')
  AND (parent IS NULL OR parent IN (SELECT id FROM public_replies))`;
const reportIsPublic = `p.decision='allow' AND (f.reply='' OR f.reply IN
  (SELECT id FROM public_replies WHERE post=f.post))`;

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
    const where=cursor ? `WHERE (${columns})>(${cursor.map(()=>"?").join(",")})` : "";
    const bindings=queue==="pending" ? [priorityPattern,actor.id,priorityPattern,actor.id] : [];
    return db.prepare(`${publicReplies}, queue AS (${reviewQueries[queue]})
      SELECT * FROM queue ${where} ORDER BY ${columns} LIMIT ${reviewPageSize+1}`).bind(...bindings,...(cursor ?? []));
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

async function changeDecision(db, actor, table, predicate, keys, decision, reason, { clearAttachment = false, extraStatements = [] } = {}) {
  const date = new Date().toISOString();
  const clearClause = clearAttachment ? ", attachment=NULL" : "";
  // 处置与流水使用同一个条件和事务。重试或他人已处理时不会写入重复流水。
  const [, result] = await db.batch([
    db.prepare(`${publicReplies} INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,id,?,?,?,? FROM ${table} WHERE ${predicate}`)
      .bind(crypto.randomUUID(),actor.id,decision,reason,date,...keys),
    db.prepare(`${publicReplies} UPDATE ${table} SET decision=?,reason=?,reviewed=1,
      published=CASE WHEN ?='allow' THEN ? ELSE published END${clearClause}
      WHERE ${predicate} RETURNING id`).bind(decision,reason,decision,date,...keys),
    ...extraStatements,
  ]);
  if (!result.results.length) throw new Problem(409,"内容已处理或当前不可操作。");
  return {decision};
}

export async function reviewItem(db, actor, id, data) {
  requireReviewer(actor);
  if (!["allow","revise"].includes(data.verdict)) throw new Problem(400,"请选择审核结果。");
  const reply = id.startsWith("r-");
  const reason = data.verdict === "allow" ? "审核通过，已公开。" : textField(data,"reason",180);
  const guard = data.verdict === "allow" && reply ? " AND " + parentIsPublic : "";
  return changeDecision(db,actor,reply ? "replies" : "posts",
    "id=? AND decision='review' AND owner IS DISTINCT FROM ?" + guard,[id,actor.id],data.verdict,reason);
}

export async function handleContent(db, actor, post, action, data, store = null) {
  if (action === "hide") requireReviewer(actor);
  if (action === "report") await requireMember(db,actor);
  const reply = data.replyId == null || data.replyId === "" ? "" : textField(data,"replyId",128);
  const table = reply ? "replies" : "posts";
  const match = reply ? "id=? AND post=?" : "id=?";
  const keys = reply ? [reply,post] : [post];
  const visibility = reply ? "id IN (SELECT id FROM public_replies)" : "decision='allow'";
  if (action === "withdraw") {
    const predicate = match + " AND owner=? AND decision IN ('allow','review','revise')";
    const withdrawKeys = [...keys, actor.id];
    const existing = store
      ? await db.prepare(`SELECT attachment FROM ${table} WHERE ${predicate}`).bind(...withdrawKeys).first()
      : null;
    const outcome = await changeDecision(
      db,
      actor,
      table,
      predicate,
      withdrawKeys,
      "withdrawn",
      "作者已撤回。",
      { clearAttachment: true }
    );
    // 撤回没有恢复路径：数据库状态切换成功后再回收私有桶中的附件对象；
    // 若对象删除偶发失败，discardAttachment 会记录告警，后续可由孤儿清理脚本补扫。
    if (existing?.attachment && store) {
      await discardAttachment(store, reply || post);
    }
    return outcome;
  }
  if (action === "hide") {
    // 版务下架暂留私有桶对象与 attachment 元数据以支持复核与未来恢复，
    // 下载接口已按 decision='allow' 拒绝访问（返回 404）；
    // 同时自动关闭指向该帖（或其下全部回复）/ 该回复的未处理举报，避免陈旧举报残留（#237-15）。
    const reason = textField(data,"reason",180);
    const closeReports = db.prepare(`UPDATE reports SET closed=1
      WHERE closed=0 AND post=? AND (?='' OR reply=?)
        AND EXISTS (SELECT 1 FROM ${table} WHERE ${match} AND decision='hidden')`)
      .bind(post,reply,reply,...keys);
    return changeDecision(db,actor,table,match + " AND " + visibility,keys,"hidden",reason,{
      extraStatements:[closeReports],
    });
  }
  if (typeof data.reason!=="string" || !Object.hasOwn(reportReasons,data.reason)) throw new Problem(400,"请选择举报原因。");
  const result = await db.prepare(`${publicReplies}
    INSERT INTO reports(id,post,reply,reporter,reason,date)
    SELECT ?,?,?,?,?,? FROM ${table} WHERE ${match} AND ${visibility} AND owner IS DISTINCT FROM ?
    ON CONFLICT(reporter,post,reply) DO NOTHING`)
    .bind(crypto.randomUUID(),post,reply,actor.id,data.reason,new Date().toISOString(),...keys,actor.id).run();
  if (!result.meta.changes) {
    const prior = await db.prepare("SELECT id FROM reports WHERE reporter=? AND post=? AND reply=?").bind(actor.id,post,reply).first();
    if (!prior) throw new Problem(404,"内容当前不可举报。");
  }
  return {reported:true};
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
