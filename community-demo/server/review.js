import { reportReasons } from "../shared/content.js";
import { requireMember, requireReviewer } from "./membership.js";
import { parseStoredJson, Problem, publicReplies, textField } from "./storage.js";

const parentIsPublic = `EXISTS (SELECT 1 FROM posts p WHERE p.id=replies.post AND p.decision='allow')
  AND (parent IS NULL OR parent IN (SELECT id FROM public_replies))`;
const reportIsPublic = `p.decision='allow' AND (f.reply='' OR f.reply IN
  (SELECT id FROM public_replies WHERE post=f.post))`;

export async function reviewQueue(db, actor) {
  requireReviewer(actor);
  const [pending, reports] = await db.batch([
    db.prepare(`${publicReplies}
      SELECT id,id AS post,title,body,policy,reason,date FROM posts WHERE decision='review' AND owner IS DISTINCT FROM ?
      UNION ALL
      SELECT replies.id,replies.post,p.title,replies.body,NULL,replies.reason,replies.date FROM replies
      JOIN posts p ON p.id=replies.post WHERE replies.decision='review' AND replies.owner IS DISTINCT FROM ? AND ${parentIsPublic}
      ORDER BY date LIMIT 100`).bind(actor.id,actor.id),
    db.prepare(`${publicReplies}
      SELECT f.id,f.post,f.reply,f.reason,p.title,COALESCE(r.body,p.body) AS body FROM reports f
      JOIN posts p ON p.id=f.post LEFT JOIN replies r ON r.id=f.reply AND r.post=f.post
      WHERE f.closed=0 AND ${reportIsPublic} ORDER BY f.date LIMIT 100`),
  ]);
  return {pending:pending.results.map(item=>({...item,policy:parseStoredJson(item.policy)})),reports:reports.results};
}

async function changeDecision(db, actor, table, predicate, keys, decision, reason) {
  const date = new Date().toISOString();
  // 处置与流水使用同一个条件和事务。重试或他人已处理时不会写入重复流水。
  const [, result] = await db.batch([
    db.prepare(`${publicReplies} INSERT INTO moderation_events(id,target,actor,action,reason,date)
      SELECT ?,id,?,?,?,? FROM ${table} WHERE ${predicate}`)
      .bind(crypto.randomUUID(),actor.id,decision,reason,date,...keys),
    db.prepare(`${publicReplies} UPDATE ${table} SET decision=?,reason=?,reviewed=1,
      published=CASE WHEN ?='allow' THEN ? ELSE published END
      WHERE ${predicate} RETURNING id`).bind(decision,reason,decision,date,...keys),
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

export async function handleContent(db, actor, post, action, data) {
  if (action === "hide") requireReviewer(actor);
  if (action === "report") await requireMember(db,actor);
  const reply = data.replyId == null || data.replyId === "" ? "" : textField(data,"replyId",128);
  const table = reply ? "replies" : "posts";
  const match = reply ? "id=? AND post=?" : "id=?";
  const keys = reply ? [reply,post] : [post];
  const visibility = reply ? "id IN (SELECT id FROM public_replies)" : "decision='allow'";
  if (action === "withdraw") {
    return changeDecision(db,actor,table,match + " AND owner=? AND decision IN ('allow','review','revise')",
      [...keys,actor.id],"withdrawn","作者已撤回。");
  }
  if (action === "hide") {
    const reason = textField(data,"reason",180);
    return changeDecision(db,actor,table,match + " AND " + visibility,keys,"hidden",reason);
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
