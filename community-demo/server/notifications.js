import { Problem, publicReplies } from "./storage.js";

// #303 社区站内通知：回答、追问、采纳和版务处理。
//
// 写入：触发操作与通知放在同一个事务里，通知只记录「谁、什么事、哪条内容」，不复制标题和正文。
// 按（接收人, 类型, 来源）唯一，来源是回复编号、被采纳的回答编号或版务流水编号，重复提交和重试只留一条。
// 读取：每次按帖子和回复的当前状态重新判断，内容后来被撤回、下架或取消采纳时，通知不再返回也不计未读。

const moderationKinds = "('hidden','restored','locked')";

// 接收人能否看到这篇帖子。#226 私密圈合入后，在这里补上圈子成员条件，列表、未读数和标题都走这一处。
const postVisible = alias => `${alias}.decision='allow'`;

const insertColumns = "INSERT INTO notifications(id,recipient,kind,post,reply,source,created_at)";

// 一条回复公开后通知对方：回答通知帖子作者，追问和楼中回复通知上一条发言的作者。
// 回复不公开（复核中、已撤回、上级不可见）或回复自己时不写入。
export function replyNotification(db, replyId, date = new Date().toISOString()) {
  return db.prepare(`${publicReplies} ${insertColumns}
    SELECT ?,target.recipient,target.kind,target.post,target.id,target.id,?
    FROM (SELECT r.id,r.post,r.owner AS author,
        CASE WHEN r.parent IS NULL THEN p.owner ELSE parent.owner END AS recipient,
        CASE WHEN r.parent IS NULL THEN 'reply' ELSE 'followup' END AS kind
      FROM replies r JOIN posts p ON p.id=r.post
      LEFT JOIN replies parent ON parent.id=r.parent AND parent.post=r.post
      WHERE r.id=? AND p.decision='allow' AND r.id IN (SELECT id FROM public_replies)) target
    WHERE target.recipient IS NOT NULL AND target.recipient IS DISTINCT FROM target.author
    ON CONFLICT(recipient,kind,source) DO NOTHING`).bind(crypto.randomUUID(),date,replyId);
}

// 采纳成功后通知回答作者。提问者采纳自己（本来就不允许）或回答没有账号归属时不写入。
export function acceptedNotification(db, postId, answerId, date = new Date().toISOString()) {
  return db.prepare(`${publicReplies} ${insertColumns}
    SELECT ?,r.owner,'accepted',p.id,r.id,r.id,?
    FROM posts p JOIN replies r ON r.id=p.accepted AND r.post=p.id
    WHERE p.id=? AND p.accepted=? AND p.decision='allow' AND r.id IN (SELECT id FROM public_replies)
      AND r.owner IS NOT NULL AND r.owner IS DISTINCT FROM p.owner
    ON CONFLICT(recipient,kind,source) DO NOTHING`).bind(crypto.randomUUID(),date,postId,answerId);
}

// 版务下架、恢复或关闭回复后通知内容作者，理由从版务流水读取。
// 只有流水真的写入（即本次操作生效）时才会有通知；版务处理自己的内容不通知。
export function moderationNotification(db, event, kind, table, post, reply = "") {
  return db.prepare(`${insertColumns}
    SELECT ?,c.owner,?,?,?,e.id,e.date FROM moderation_events e JOIN ${table} c ON c.id=e.target
    WHERE e.id=? AND c.owner IS NOT NULL AND c.owner IS DISTINCT FROM e.actor
    ON CONFLICT(recipient,kind,source) DO NOTHING`).bind(crypto.randomUUID(),kind,post,reply,event);
}

// 当前仍然成立、接收人仍可查看的通知。需要绑定一个参数：接收人。
const visibleNotifications = `${publicReplies}, live AS (
  SELECT n.* FROM notifications n JOIN posts p ON p.id=n.post
  LEFT JOIN moderation_events e ON e.id=n.source
  WHERE n.recipient=? AND (
    (n.kind IN ('reply','followup') AND ${postVisible("p")} AND n.reply IN (SELECT id FROM public_replies))
    OR (n.kind='accepted' AND ${postVisible("p")} AND p.accepted=n.reply AND n.reply IN (SELECT id FROM public_replies))
    OR (n.kind IN ${moderationKinds} AND e.id IS NOT NULL)
  )
)`;

// 同一帖子未读的多条回答合并成一条显示，所以未读数按「帖子的回答」和其余单条通知分别计数。
const unreadGroups = `COUNT(DISTINCT CASE WHEN kind='reply' THEN 'post:' || post ELSE id END)`;

export async function unreadNotifications(db, actor) {
  const row = await db.prepare(`${visibleNotifications}
    SELECT ${unreadGroups} AS unread FROM live WHERE read_at IS NULL`).bind(actor.id).first();
  return Number(row?.unread ?? 0);
}

const pageSize = 30;

function readCursor(value) {
  if (value == null || value === "") return null;
  let cursor;
  try { cursor = JSON.parse(value); } catch { cursor = null; }
  if (!Array.isArray(cursor) || cursor.length !== 2 || !cursor.every(item => typeof item === "string" && item.length <= 128)) {
    throw new Problem(400,"通知列表位置已失效，请刷新后重试。");
  }
  return cursor;
}

const describe = {
  reply: (item, people) => people > 1 ? `${item.actorName} 等 ${people} 人回答了你的帖子`
    : item.ids.length > 1 ? `${item.actorName} 回答了你的帖子（${item.ids.length} 条新回答）` : `${item.actorName} 回答了你的帖子`,
  followup: item => item.parentIsAnswer ? `${item.actorName} 追问了你的回答` : `${item.actorName} 回复了你的追问`,
  accepted: item => `${item.actorName} 采纳了你的回答`,
  hidden: item => item.reply ? "你的回复已被版务下架" : "你的帖子已被版务下架",
  restored: item => item.reply ? "你的回复已由版务恢复" : "你的帖子已由版务恢复",
  locked: () => "你的帖子已被版务关闭回复",
};

export async function listNotifications(db, actor, params) {
  const cursor = readCursor(params.get("cursor"));
  const [page,unread] = await db.batch([
    db.prepare(`${visibleNotifications}
      SELECT n.id,n.kind,n.post,n.reply,n.created_at AS date,n.read_at AS "readAt",
        CASE WHEN ${postVisible("p")} OR p.owner=n.recipient THEN p.title END AS title,
        CASE WHEN n.kind='accepted' THEN COALESCE(pa.display_name,p.author_name)
          WHEN n.kind IN ('reply','followup') THEN COALESCE(ra.display_name,r.author_name) END AS "actorName",
        CASE WHEN parent.id IS NOT NULL AND parent.parent IS NULL THEN 1 ELSE 0 END AS "parentIsAnswer",
        CASE WHEN n.kind IN ('hidden','restored') THEN e.reason END AS reason
      FROM live n JOIN posts p ON p.id=n.post
      LEFT JOIN replies r ON r.id=n.reply AND r.post=n.post
      LEFT JOIN replies parent ON parent.id=r.parent AND parent.post=r.post
      LEFT JOIN community_profiles ra ON ra.owner=r.owner
      LEFT JOIN community_profiles pa ON pa.owner=p.owner
      LEFT JOIN moderation_events e ON e.id=n.source
      ${cursor ? "WHERE (n.created_at,n.id)<(?,?)" : ""}
      ORDER BY n.created_at DESC,n.id DESC LIMIT ${pageSize+1}`).bind(actor.id,...(cursor ?? [])),
    db.prepare(`${visibleNotifications} SELECT ${unreadGroups} AS unread FROM live WHERE read_at IS NULL`).bind(actor.id),
  ]);
  const rows = page.results.slice(0,pageSize), last = rows.at(-1);
  const items = [], groups = new Map();
  for (const row of rows) {
    row.parentIsAnswer = Boolean(Number(row.parentIsAnswer));
    // 同一帖子的未读回答合并，链接到最早的一条，方便从头读起。
    if (row.kind === "reply" && !row.readAt) {
      const group = groups.get(row.post);
      if (group) {
        group.ids.push(row.id);
        group.actors.add(row.actorName);
        group.reply = row.reply;
        continue;
      }
      const created = {...row,ids:[row.id],actors:new Set([row.actorName])};
      groups.set(row.post,created);
      items.push(created);
      continue;
    }
    items.push({...row,ids:[row.id]});
  }
  return {
    unread:Number(unread.results[0]?.unread ?? 0),
    cursor:page.results.length > pageSize ? JSON.stringify([last.date,last.id]) : null,
    items:items.map(({actors,parentIsAnswer,...item}) => {
      const people = actors?.size ?? 1;
      const view = {...item,parentIsAnswer};
      return {
        id:item.ids[0], ids:item.ids, kind:item.kind, post:item.post, reply:item.reply || null,
        date:item.date, read:Boolean(item.readAt), title:item.title ?? null, reason:item.reason ?? null,
        text:describe[item.kind](view,people),
        anchor:item.reply ? "reply-" + item.reply : "",
      };
    }),
  };
}

// 标记已读：按通知编号（通知列表）、按回复编号（「回复我的」列表），或全部。只改本人的通知，重复调用无副作用。
export async function readNotifications(db, actor, data) {
  const now = new Date().toISOString();
  if (data.all === true) {
    await db.prepare("UPDATE notifications SET read_at=? WHERE recipient=? AND read_at IS NULL").bind(now,actor.id).run();
  } else {
    const ids = data.ids ?? [], replies = data.replies ?? [];
    const valid = list => Array.isArray(list) && list.length <= 100 && list.every(id => typeof id === "string" && id.length <= 128);
    if (!valid(ids) || !valid(replies) || !ids.length && !replies.length) throw new Problem(400,"请选择要标为已读的通知。");
    const statements = [];
    if (ids.length) statements.push(db.prepare(`UPDATE notifications SET read_at=?
      WHERE recipient=? AND read_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`).bind(now,actor.id,...ids));
    if (replies.length) statements.push(db.prepare(`UPDATE notifications SET read_at=?
      WHERE recipient=? AND read_at IS NULL AND kind IN ('reply','followup')
        AND reply IN (${replies.map(() => "?").join(",")})`).bind(now,actor.id,...replies));
    await db.batch(statements);
  }
  return {unread:await unreadNotifications(db,actor)};
}
