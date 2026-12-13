import { matchFeedPost, searchKeywords } from "../shared/feed-search.js";
import { circleVisible, eventMillis, loadPosts, Problem, publicReplies, seed } from "./storage.js";

const scopes = {
  all:"1=1",question:"p.type='question'","question-unanswered":"p.type='question'",
  discussion:"p.type='discussion'",official:"p.type IN ('letter','release')",
  knowledge:"p.type IN ('experience','resource')","knowledge-materials":"p.type='resource'",
  saved:"EXISTS (SELECT 1 FROM saves s WHERE s.post=p.id AND s.owner=?)",
};
const scores = {active:"active",newest:"published",replies:"replies",hot:"hot"};
const dateValues=[...new Set(seed.posts.flatMap(post=>[post.date,...(post.replies ?? []).map(reply=>reply.date ?? post.date)]))]
  .map(date=>[date,new Date(eventMillis(date)).toISOString()]);
const dateTable=`seed_dates(raw,iso) AS (VALUES ${dateValues.map(()=>"(?,?)").join(",")})`;
const dateKeys=dateValues.flat();
const maxPage=50;
const scanSize=50;
const scanLimit=300;

function feedCursor(value, order) {
  if (!value) return null;
  let cursor;
  try {cursor=JSON.parse(value);} catch { /* Invalid cursor. */ }
  const numeric=order==="replies" || order==="hot";
  if (!Array.isArray(cursor) || cursor.length!==5 || ![0,1].includes(cursor[0])
      || !(numeric ? Number.isSafeInteger(cursor[1]) && cursor[1]>=0 : typeof cursor[1]==="string" && cursor[1].length<=40)
      || !cursor.slice(2).every((key,index)=>typeof key==="string" && key.length<=(index===2 ? 128 : 40))) {
    throw new Problem(400,"列表位置已失效，请重新查询。");
  }
  return cursor;
}

function parseFeed(params, actor) {
  const view=params.get("view") ?? "all";
  const order=params.get("sort") ?? "active";
  const circle=params.get("circle") ?? "";
  const resource=params.get("resource") ?? "";
  const query=params.get("q") ?? "";
  const school=params.get("school") ?? "";
  const limit=Number(params.get("limit") ?? 20);
  if (!Object.hasOwn(scopes,view) || !Object.hasOwn(scores,order) || [...query].length>100
      || !Number.isInteger(limit) || limit<1 || limit>maxPage || circle && !/^[\w-]{1,64}$/.test(circle)
      || school && ([...school].length>60 || /[\p{Cc}\p{Cf}]/u.test(school))
      || resource && !seed.resources.some(item=>item.id===resource)) {
    throw new Problem(400,"请检查帖子列表的筛选、排序和每页数量。");
  }
  const where=[scopes[view]];
  const keys=view==="saved" ? [actor.id] : [];
  if (circle==="community") where.push("p.circle IS NULL");
  else if (circle) {
    where.push("p.circle=?");
    keys.push(circle);
  }
  if (resource) {
    where.push(`(p.resource=? OR EXISTS (
      SELECT 1 FROM public_replies visible JOIN replies r ON r.id=visible.id WHERE r.post=p.id AND r.resource=?
    ))`);
    keys.push(resource,resource);
  }
  if (school.trim()) {
    // #195 按作者学校筛选：学校在个人资料里，只匹配已公开的帖子。
    where.push("EXISTS (SELECT 1 FROM community_profiles sp WHERE sp.owner=p.owner AND sp.school=?)");
    keys.push(school.trim());
  }
  return {where:where.join(" AND "),keys,unanswered:view==="question-unanswered",
    order,limit,keywords:searchKeywords(query),cursor:feedCursor(params.get("cursor"),order)};
}

function rankQuery(db, options, now, cursor, limit) {
  const cutoff=new Date(now-7*86400_000).toISOString(), end=new Date(now).toISOString();
  const score=scores[options.order];
  const cursorFilter=cursor ? "WHERE (pinned,score,active,published,id)<(?,?,?,?,?)" : "";
  return db.prepare(`${publicReplies},${dateTable},
    visible_posts AS (
      SELECT p.id,${options.pinnedFirst===false ? "0" : "p.pinned"} AS pinned,p.type,COALESCE(d.iso,p.published,p.date) AS published
      FROM posts p LEFT JOIN seed_dates d ON d.raw=COALESCE(p.published,p.date)
      WHERE p.decision='allow' AND ${options.where}
    ), discussion AS (
      SELECT r.post,r.parent,r.owner,r.author,COALESCE(d.iso,r.published,r.date) AS occurred
      FROM public_replies visible JOIN replies r ON r.id=visible.id
      JOIN visible_posts p ON p.id=r.post
      LEFT JOIN seed_dates d ON d.raw=COALESCE(r.published,r.date)
    ), counts AS (
      SELECT post,MAX(occurred) AS latest,COUNT(*) AS total,
        SUM(CASE WHEN parent IS NULL THEN 1 ELSE 0 END) AS top,
        COUNT(DISTINCT CASE WHEN occurred>=? AND occurred<=? THEN COALESCE(owner,'seed:' || author) END) AS hot
      FROM discussion GROUP BY post
    ), ranked AS (
      SELECT p.id,p.pinned,p.published,
        CASE WHEN counts.latest>p.published THEN counts.latest ELSE p.published END AS active,
        COALESCE(CASE WHEN p.type='question' THEN counts.top ELSE counts.total END,0) AS replies,
        COALESCE(counts.hot,0) AS hot
      FROM visible_posts p LEFT JOIN counts ON counts.post=p.id
      ${options.unanswered ? "WHERE COALESCE(counts.top,0)=0" : ""}
    ), scored AS (
      SELECT id,pinned,active,published,${score} AS score FROM ranked
    )
    SELECT id,pinned,active,published,score FROM scored
    ${cursorFilter} ORDER BY pinned DESC,score DESC,active DESC,published DESC,id DESC LIMIT ?`)
    .bind(...dateKeys,...options.keys,cutoff,end,...(cursor ?? []),limit);
}

function cursorValues(row, order) {
  const score=order==="hot" || order==="replies" ? Number(row.score) : row.score;
  return [Number(row.pinned),score,row.active,row.published,row.id];
}

async function searchContext(db, actor) {
  // #226 私密圈的名字也不外泄：只返回公开圈和本人所在的圈。
  const [{results:circles}]=await db.batch([db.prepare(`SELECT c.id,c.name FROM circles c
    WHERE c.visibility='public' OR EXISTS (SELECT 1 FROM circle_members m WHERE m.circle=c.id AND m.owner=?)
    ORDER BY c.owner IS NOT NULL,c.id`).bind(actor.id)]);
  return {types:seed.types,profiles:seed.profiles,circles:new Map(circles.map(item=>[item.id,item.name])),
    resources:new Map(seed.resources.map(item=>[item.id,item.name]))};
}

export async function readFeed(db, actor, params) {
  const options=parseFeed(params,actor), now=Date.now();
  if (!options.keywords.length) {
    const [{results}]=await db.batch([rankQuery(db,options,now,options.cursor,options.limit+1)]);
    const selected=results.slice(0,options.limit);
    return {posts:await loadPosts(db,actor,selected.map(row=>row.id)),matches:{},
      cursor:results.length>options.limit ? JSON.stringify(cursorValues(selected.at(-1),options.order)) : null};
  }

  // Keep the same NFKC and reply-matching semantics on every database engine.
  // Search a bounded set of ranked candidates per request and return a continuation even when the page is empty.
  const context=await searchContext(db,actor);
  const [{results}]=await db.batch([rankQuery(db,options,now,options.cursor,scanLimit+1)]);
  const eligible=results.slice(0,scanLimit);
  const posts=[], matches={};
  let cursor=options.cursor;
  for (let start=0;start<eligible.length;start+=scanSize) {
    const selected=eligible.slice(start,start+scanSize);
    const candidates=await loadPosts(db,actor,selected.map(row=>row.id));
    const byId=new Map(candidates.map(post=>[post.id,post]));
    for (const [index,row] of selected.entries()) {
      cursor=cursorValues(row,options.order);
      const post=byId.get(row.id);
      const match=post && matchFeedPost(post,options.keywords,context);
      if (!match) continue;
      posts.push(post);
      if (match.replyId) matches[post.id]=match.replyId;
      if (posts.length===options.limit) return {posts,matches,
        cursor:start+index+1<results.length ? JSON.stringify(cursor) : null};
    }
  }
  return {posts,matches,cursor:results.length>scanLimit ? JSON.stringify(cursor) : null};
}

export async function feedHighlights(db, actor) {
  const topic={order:"hot",keys:[],pinnedFirst:false};
  const now=Date.now();
  const [official,active,sample]=await db.batch([
    db.prepare(`WITH ${dateTable}
      SELECT p.id FROM posts p LEFT JOIN seed_dates d ON d.raw=COALESCE(p.published,p.date)
      WHERE p.type='letter' AND p.author='mentor' AND p.decision='allow'
      ORDER BY p.owner IS NULL,COALESCE(d.iso,p.published,p.date) DESC,p.id DESC LIMIT 1`).bind(...dateKeys),
    rankQuery(db,{...topic,where:"p.type='discussion' AND p.owner IS NOT NULL"},now,null,1),
    rankQuery(db,{...topic,where:"p.type='discussion' AND p.owner IS NULL"},now,null,1),
  ]);
  const candidate=active.results[0];
  const highlighted=Number(candidate?.score)>0 ? candidate : sample.results[0];
  const ids=[official.results[0]?.id,highlighted?.id].filter(Boolean);
  return {posts:await loadPosts(db,actor,ids)};
}

export async function incomingReplies(db, actor, params) {
  const limit=Number(params.get("limit") ?? 30);
  if (!Number.isInteger(limit) || limit<1 || limit>maxPage) throw new Problem(400,"请检查每页数量。");
  let cursor;
  try {cursor=params.has("cursor") ? JSON.parse(params.get("cursor")) : null;}
  catch {throw new Problem(400,"回复列表位置无效。");}
  if (cursor!=null && (!Array.isArray(cursor) || cursor.length!==2 || !cursor.every(key=>typeof key==="string" && key.length<=128))) {
    throw new Problem(400,"回复列表位置无效。");
  }
  const [{results}]=await db.batch([db.prepare(`${publicReplies}
    SELECT r.id,r.post,p.title,COALESCE(a.display_name,r.author_name) AS "authorName",r.body,
      COALESCE(r.published,r.date) AS date,
      CASE WHEN n.id IS NOT NULL AND n.read_at IS NULL THEN 1 ELSE 0 END AS unread
    FROM public_replies visible JOIN replies r ON r.id=visible.id JOIN posts p ON p.id=r.post
    LEFT JOIN replies parent ON parent.id=r.parent
    LEFT JOIN community_profiles a ON a.owner=r.owner
    -- #303 与站内通知共用已读状态：有未读通知的回复标为未读，功能上线前的旧回复视为已读。
    LEFT JOIN notifications n ON n.recipient=? AND n.kind IN ('reply','followup') AND n.source=r.id
    WHERE r.owner IS DISTINCT FROM ? AND ((r.parent IS NULL AND p.owner=?) OR parent.owner=?)
      AND ${circleVisible("p")}
      ${cursor ? "AND (COALESCE(r.published,r.date),r.id)<(?,?)" : ""}
    ORDER BY date DESC,r.id DESC LIMIT ?`).bind(actor.id,actor.id,actor.id,actor.id,actor.id,...(cursor ?? []),limit+1)]);
  const items=results.slice(0,limit).map(item=>({...item,unread:Boolean(Number(item.unread))})), last=items.at(-1);
  return {items,cursor:results.length>limit ? JSON.stringify([last.date,last.id]) : null};
}
