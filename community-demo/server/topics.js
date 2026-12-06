import { activeMember, memberBindings } from "./membership.js";
import { moderate } from "./moderate.js";
import { circleVisible, Problem, publicReplies, textField } from "./storage.js";

const pageSize = 20;
const liveTopic = "p.topic_round IS NOT NULL AND p.type='discussion' AND p.decision='allow'";
const selectedTopic = liveTopic + " AND p.topic_selected=1";
const visibleAnswer = `LEFT JOIN posts a ON a.id=(
  SELECT letter.id FROM posts letter WHERE letter.answers_topic=p.id AND letter.type='letter'
    AND letter.author='mentor' AND letter.decision='allow'
  ORDER BY COALESCE(letter.published,letter.date) DESC,letter.id DESC LIMIT 1)`;
const serialize = row => ({
  ...row,closed:Boolean(row.closed),supported:Boolean(row.supported),selected:Boolean(row.selected),
  supports:Number(row.supports),participants:Number(row.participants),
});

function topicRows(db, actor, filter, bindings, pagination = "") {
  return db.prepare(`${publicReplies}
    SELECT p.id,p.title,p.topic_selected AS selected,t.closed,
      (SELECT COUNT(*) FROM topic_supports s WHERE s.post=p.id) AS supports,
      EXISTS (SELECT 1 FROM topic_supports s WHERE s.post=p.id AND s.owner=?) AS supported,
      (SELECT COUNT(DISTINCT r.owner) FROM replies r JOIN public_replies visible ON visible.id=r.id
        WHERE r.post=p.id) AS participants,
      a.id AS "answerId",a.title AS "answerTitle"
    FROM posts p JOIN topic_rounds t ON t.id=p.topic_round
    ${visibleAnswer}
    WHERE ${liveTopic} AND ${circleVisible("p")} AND ${filter} ${pagination}`).bind(actor.id,actor.id,...bindings);
}

export async function readTopicBoard(db, actor, params) {
  const roundId = params.get("round");
  const sort = params.get("sort") ?? "supports";
  const page = Number(params.get("page") ?? 1);
  if (!["supports","participants"].includes(sort) || !Number.isInteger(page) || page < 1 || page > 100000) {
    throw new Problem(400,"请检查榜单排序和页码。");
  }
  const [{results:rounds}] = await db.batch([db.prepare(
    'SELECT id,title,closed,created_at AS "createdAt" FROM topic_rounds ORDER BY closed,created_at DESC,id DESC',
  )]);
  const round = roundId ? rounds.find(item=>item.id===roundId) : rounds[0];
  if (roundId && !round) throw new Problem(404,"征集轮次不存在。");
  const topics = round ? (await db.batch([
    topicRows(db,actor,"p.topic_round=?",[round.id,pageSize+1,pageSize*(page-1)],
      `ORDER BY ${sort} DESC,COALESCE(p.published,p.date) DESC,p.id DESC LIMIT ? OFFSET ?`),
  ]))[0].results : [];
  return {
    rounds:rounds.map(item=>({...item,closed:Boolean(item.closed)})),roundId:round?.id ?? null,
    topics:topics.slice(0,pageSize).map(serialize),hasNext:topics.length>pageSize,
  };
}

export async function readTopicThread(db, actor, id) {
  const [topic,source] = await db.batch([
    topicRows(db,actor,"p.id=?",[id]),
    db.prepare(`SELECT p.id,p.title FROM posts letter JOIN posts p ON p.id=letter.answers_topic
      WHERE letter.id=? AND letter.type='letter' AND letter.decision='allow' AND ${selectedTopic}`).bind(id),
  ]);
  return {topic:topic.results[0] ? serialize(topic.results[0]) : null,source:source.results[0] ?? null};
}

export function checkTopicPublication(actor, data, type) {
  if (data.topicRound != null) {
    if (type!=="discussion" || data.answersTopic != null) throw new Problem(400,"请选择征集议题类型。");
    return {round:textField(data,"topicRound",128),answer:null};
  }
  if (data.answersTopic == null) return null;
  if (type!=="letter" || !actor.pilotMentor) throw new Problem(403,"只有宗主可以发布选题答疑。");
  return {round:null,answer:textField(data,"answersTopic",128)};
}

export async function openTopicRound(db, actor, data) {
  if (!actor.pilotMentor) throw new Problem(403,"只有宗主可以创建征集轮次。");
  const title=textField(data,"title",60);
  const verdict=moderate(title,"");
  if (verdict.decision!=="allow") throw new Problem(422,verdict.reason);
  const created = await db.prepare(`INSERT INTO topic_rounds(id,title,created_at)
    SELECT ?,?,? WHERE ${activeMember} ON CONFLICT DO NOTHING RETURNING id`)
    .bind("topic-"+crypto.randomUUID(),title,new Date().toISOString(),...memberBindings(actor)).first();
  if (!created) throw new Problem(409,"已有进行中的征集，或试点资格已变化。");
  return created;
}

export async function closeTopicRound(db, actor, id) {
  if (!actor.pilotMentor) throw new Problem(403,"只有宗主可以结束征集轮次。");
  const closed = await db.prepare(`UPDATE topic_rounds SET closed=1 WHERE id=? AND ${activeMember} RETURNING id`)
    .bind(id,...memberBindings(actor)).first();
  if (!closed) throw new Problem(404,"征集轮次暂时不可操作。");
  return closed;
}

export async function supportTopic(db, actor, id, data) {
  if (typeof data.supported!=="boolean") throw new Problem(400,"请选择是否支持议题。");
  const eligible = `SELECT p.id FROM posts p JOIN topic_rounds t ON t.id=p.topic_round
    WHERE p.id=? AND ${liveTopic} AND t.closed=0 AND ${activeMember} AND ${circleVisible("p")}`;
  const keys = [id,...memberBindings(actor),actor.id];
  const update = data.supported
    ? db.prepare(`INSERT INTO topic_supports(post,owner) SELECT eligible.id,? FROM (${eligible}) eligible
        WHERE 1=1 ON CONFLICT(post,owner) DO NOTHING`).bind(actor.id,...keys)
    : db.prepare(`DELETE FROM topic_supports WHERE owner=? AND post IN (${eligible})`).bind(actor.id,...keys);
  const [check] = await db.batch([db.prepare(eligible).bind(...keys),update]);
  if (!check.results.length) throw new Problem(409,"当前议题暂时无法支持，请刷新后重试。");
  return {supported:data.supported};
}

export async function selectTopic(db, actor, id) {
  if (!actor.pilotMentor) throw new Problem(403,"只有宗主可以确认选题。");
  const picked = await db.prepare(`UPDATE posts AS p SET topic_selected=1
    WHERE p.id=? AND ${liveTopic} AND ${activeMember} RETURNING id`)
    .bind(id,...memberBindings(actor)).first();
  if (!picked) throw new Problem(404,"当前议题暂时不可选。");
  return picked;
}
