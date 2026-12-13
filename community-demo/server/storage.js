import seed from "./seed.json" with { type: "json" };

export { seed };
const initialized = new WeakMap();
export const circleNameKey = name => name.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}]/gu, "");

// #226 帖子所在圈子对当前账号可见：不属于圈子、公开圈，或本人是私密圈成员。需要绑定一个参数：账号 owner。
export const circleVisible = alias => `(${alias}.circle IS NULL OR EXISTS (SELECT 1 FROM circles vc
  WHERE vc.id=${alias}.circle AND (vc.visibility='public' OR EXISTS
    (SELECT 1 FROM circle_members vm WHERE vm.circle=vc.id AND vm.owner=?))))`;

export function circleView(circle, examples = false) {
  const preset = (examples ? seed.previewCircles : seed.circles).find(item=>item.id===circle.id);
  return {...circle,symbol:preset?.symbol ?? Array.from(circle.name)[0],tone:preset?.tone ?? "teal",example:examples && Boolean(preset)};
}

// Seed the circle directory for both fresh databases and existing pilot databases.
async function initialize(db, examples) {
  const presets = examples ? seed.previewCircles : seed.circles;
  const statements = presets.map(circle => db.prepare(`INSERT INTO circles(id,name,name_key)
    VALUES(?,?,?) ON CONFLICT(id) DO NOTHING`).bind(circle.id,circle.name,circleNameKey(circle.name)));
  for (const p of examples ? [...seed.posts].reverse() : []) {
    statements.push(db.prepare(`INSERT INTO posts(id,type,author,author_name,date,pinned,title,body,circle,resource,accepted)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(p.id,p.type,p.author,seed.profiles[p.author].name,
        p.date,Number(Boolean(p.pinned)),p.title,p.body,p.circle ?? null,p.resource ?? null,p.accepted ?? null));
    for (const r of p.replies ?? []) {
      statements.push(db.prepare(`INSERT INTO replies(id,post,author,author_name,date,body,parent,resource)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(r.id,p.id,r.author,seed.profiles[r.author].name,
          r.date ?? p.date,r.body,r.parent ?? null,r.resource ?? null));
    }
  }
  await db.batch(statements);
}

export async function ready(db, examples) {
  if (!initialized.has(db)) initialized.set(db,initialize(db,examples).catch(error => {
    initialized.delete(db); throw error;
  }));
  await initialized.get(db);
}

export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Attach a reply only when its post and every ancestor are visible.
export const publicReplies = `WITH RECURSIVE public_replies(id,post) AS (
  SELECT r.id,r.post FROM replies r JOIN posts p ON p.id=r.post
    WHERE p.decision='allow' AND r.decision='allow' AND r.parent IS NULL
  UNION ALL
  SELECT r.id,r.post FROM public_replies v JOIN replies r ON r.post=v.post AND r.parent=v.id
    WHERE r.decision='allow'
)`;
export const profileColumns = 'public_id AS id,handle,display_name AS name,avatar_key AS "avatarKey",bio,school,department';

const avatarPath = key => key ? "/api/community/avatars/" + key : null;

export function profileView(record) {
  const {id,handle,name,avatarKey,bio,school,department} = record;
  return {id,handle,name,avatarUrl:avatarPath(avatarKey),bio:bio ?? "",
    school:school ?? "", department:department ?? ""};
}

export async function ownProfile(db,actor) {
  const find = db.prepare(`SELECT ${profileColumns} FROM community_profiles WHERE owner=?`).bind(actor.id);
  const current = await find.first();
  if (current) return current;
  const id = crypto.randomUUID();
  const handle = "u_" + id.replace(/-/g,"").slice(0,20);
  const inserted = await db.prepare(`INSERT INTO community_profiles(owner,public_id,handle,display_name)
    VALUES(?,?,?,?) ON CONFLICT(owner) DO NOTHING RETURNING ${profileColumns}`)
    .bind(actor.id,id,handle,actor.name).first();
  return inserted ?? await find.first();
}

function visibleFields(alias) {
  return `${alias}.id,${alias}.author,COALESCE(a.display_name,${alias}.author_name) AS "authorName",
    ${alias}.owner,COALESCE(${alias}.published,${alias}.date) AS date,${alias}.body,${alias}.resource,
    a.public_id AS "profileId",a.avatar_key AS "avatarKey"`;
}
export function eventMillis(value) {
  const legacy = /^(\d+)月(\d+)日$/.exec(value);
  if (!legacy) return Date.parse(value);
  return Date.UTC(seed.seedYear, Number(legacy[1]) - 1, Number(legacy[2])) - 8 * 3600000;
}

function publicItem(item, actor) {
  item.example = item.owner == null;
  if (item.owner) item.date = new Intl.DateTimeFormat("zh-CN",{
    timeZone:"Asia/Shanghai",month:"long",day:"numeric"
  }).format(new Date(item.date));
  item.owner = actor && actor.id === item.owner ? actor.id : null;
  item.avatarUrl = avatarPath(item.avatarKey);
  delete item.avatarKey;
  return item;
}

export async function snapshot(db, actor, access, authMode, limit = postPage.first, {compact = false} = {}) {
  const session = {
    profiles: seed.profiles,
    types: seed.types,
    user: actor ? {id:actor.id,name:actor.name,admitted:Boolean(access)} : null,
    role: actor?.role ?? "member",
    authMode,
    canReview: actor?.reviewer ?? false,
  };
  if (!access) return {...session, resources:[], circles:[], posts:[], saved:[], notices:[]};
  const profile = profileView(await ownProfile(db,actor));
  session.user = {...session.user,name:profile.name,profile};

  const feedReads = compact ? [] : [
    activityPage(db,actor,limit),
    // 置顶帖和最新一封宗主通讯总在第一页里，首页重点和置顶不受窗口大小影响。
    db.prepare(`SELECT id FROM posts WHERE decision='allow' AND (pinned=1 OR id IN (
      SELECT id FROM posts WHERE type='letter' AND author='mentor' AND decision='allow'
      ORDER BY owner IS NULL,COALESCE(published,date) DESC LIMIT 1))`),
  ];
  const reads = [
    // #226 圈子列表只列公开圈和本人所在的私密圈，并带上本人在圈内的角色。
    db.prepare(`SELECT c.id,c.name,c.description,c.visibility,m.role FROM circles c
      LEFT JOIN circle_members m ON m.circle=c.id AND m.owner=?
      WHERE c.visibility='public' OR m.owner IS NOT NULL ORDER BY c.owner IS NOT NULL,c.id`).bind(actor.id),
    db.prepare(`SELECT s.post FROM saves s JOIN posts p ON p.id=s.post WHERE s.owner=? AND p.decision='allow'
      AND ${circleVisible("p")}`).bind(actor.id,actor.id),
    db.prepare(`${publicReplies}
      SELECT id,id AS post,title,body,type,circle,resource,policy,NULL AS parent,decision,reason,date FROM posts
      WHERE owner=?
      UNION ALL
      SELECT r.id,r.post,CASE WHEN p.decision='allow' THEN p.title ELSE '帖子不可查看' END,
        r.body,'reply',NULL,r.resource,NULL,r.parent,
        CASE WHEN r.decision IN ('review','allow') AND (p.decision!='allow' OR
          (r.parent IS NOT NULL AND r.parent NOT IN (SELECT id FROM public_replies))) THEN 'closed'
          ELSE r.decision END,r.reason,r.date
      FROM replies r JOIN posts p ON r.post=p.id
      WHERE r.owner=?
      ORDER BY date DESC LIMIT 100`).bind(actor.id,actor.id),
    ...feedReads,
  ];
  const [storedCircles,saved,notices,page=[],always=[]] = (await db.batch(reads)).map(query => query.results);
  const {ids,cursor} = pageResult(page,limit);
  const posts = await loadPosts(db,actor,[...new Set([...ids,...always.map(item=>item.id)])]);
  const circles = storedCircles.map(circle => circleView(circle, authMode === "preview"));
  return {...session,resources:seed.resources,circles,posts,postsCursor:cursor,
    saved:saved.map(item=>item.post),
    notices:notices.map(item=>({...item,policy:parseStoredJson(item.policy)}))};
}

// #228 快照分页：快照只带最近活跃的一页帖子，更早的帖子用游标继续取。
// 最近活跃时间 = 帖子发布时间和最后一条公开回复时间中较晚的一个，与前端 lastActivityAt 的算法一致。
export const postPage = {first:100, max:200};
const activity = `activity AS (
  SELECT p.id,CASE WHEN r.latest>COALESCE(p.published,p.date) THEN r.latest ELSE COALESCE(p.published,p.date) END AS active
  FROM posts p LEFT JOIN (
    SELECT post,MAX(COALESCE(published,date)) AS latest FROM replies
    WHERE id IN (SELECT id FROM public_replies) GROUP BY post
  ) r ON r.post=p.id
  WHERE p.decision='allow' AND ${circleVisible("p")}
)`;

function activityPage(db, actor, limit, cursor = null) {
  const filter = cursor ? "WHERE active<? OR (active=? AND id<?)" : "";
  const keys = cursor ? [cursor[0],cursor[0],cursor[1]] : [];
  return db.prepare(`${publicReplies}, ${activity}
    SELECT id,active FROM activity ${filter} ORDER BY active DESC,id DESC LIMIT ${limit+1}`).bind(actor.id,...keys);
}

function pageResult(rows, limit) {
  const shown = rows.slice(0,limit), last = shown.at(-1);
  return {ids:shown.map(row=>row.id), cursor:rows.length>limit ? JSON.stringify([last.active,last.id]) : null};
}

export function readCursor(value) {
  if (value == null || value === "") return null;
  let cursor;
  try { cursor = JSON.parse(value); } catch { cursor = null; }
  if (!Array.isArray(cursor) || cursor.length!==2 || !cursor.every(item=>typeof item==="string" && item.length<=200)) {
    throw new Problem(400,"列表位置已失效，请刷新后重试。");
  }
  return cursor;
}

// 取一页更早的帖子（带全部公开回复），供「加载更早的帖子」和按需拉全量使用。
export async function postsAfter(db, actor, cursor, limit) {
  const [{results}] = await db.batch([activityPage(db,actor,limit,cursor)]);
  const {ids,cursor:next} = pageResult(results,limit);
  return {posts:await loadPosts(db,actor,ids),cursor:next};
}

// 按编号取单帖：直达链接、收藏或通知指向的帖子不在已加载的页里时使用。
export async function readThread(db, actor, id) {
  const [post] = await loadPosts(db,actor,[id]);
  if (!post) throw new Problem(404,"帖子暂时不可查看。");
  return {post};
}

export async function linkedWorkPosts(db,actor,resource) {
  const [page] = await db.batch([db.prepare(`${publicReplies}
    SELECT p.id FROM posts p WHERE p.decision='allow' AND ${circleVisible("p")} AND (p.resource=? OR EXISTS (
      SELECT 1 FROM replies r JOIN public_replies visible ON visible.id=r.id AND visible.post=r.post
      WHERE r.post=p.id AND r.resource=?
    )) ORDER BY COALESCE(p.published,p.date) DESC,p.id DESC LIMIT 20`).bind(actor.id,resource,resource)]);
  return loadPosts(db,actor,page.results.map(row=>row.id));
}

export async function loadPosts(db, actor, ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(",");
  const [{results:posts},{results:replies},{results:helpful}] = await db.batch([
    db.prepare(`SELECT ${visibleFields("p")},a.school AS "authorSchool",a.department AS "authorDepartment",p.type,p.title,p.circle,p.policy,p.accepted,p.locked,p.pinned,p.featured,p.featured_at,p.attachment
      FROM posts p LEFT JOIN community_profiles a ON a.owner=p.owner
      WHERE p.decision='allow' AND ${circleVisible("p")} AND p.id IN (${marks})`).bind(actor.id,...ids),
    db.prepare(`${publicReplies} SELECT ${visibleFields("r")},r.post,r.parent,r.attachment
      FROM replies r LEFT JOIN community_profiles a ON a.owner=r.owner
      WHERE r.id IN (SELECT id FROM public_replies) AND r.post IN (${marks}) ORDER BY r.date,r.id`).bind(...ids),
    // #305 首层回答的「有用」数和本人是否已点。撤回或下架的回答不计入。
    db.prepare(`SELECT h.reply,COUNT(*) AS count,MAX(CASE WHEN h.owner=? THEN 1 ELSE 0 END) AS mine
      FROM answer_helpful h JOIN replies r ON r.id=h.reply JOIN posts p ON p.id=r.post
      WHERE r.post IN (${marks}) AND r.parent IS NULL AND r.decision='allow' AND p.decision='allow'
      GROUP BY h.reply`).bind(actor?.id ?? "",...ids),
  ]);
  const votes = new Map(helpful.map(row=>[row.reply,row]));
  const byId = new Map(), answerIds = new Set();
  const now = Date.now(), cutoff = now - 7 * 86400000;
  const participants = new Map();
  for (const p of posts) {
    p.publishedAt=eventMillis(p.date); p.lastActivityAt=p.publishedAt;
    publicItem(p,actor); p.policy=parseStoredJson(p.policy); p.attachment=parseStoredJson(p.attachment);
    p.pinned=Boolean(p.pinned); p.featured=Boolean(p.featured); p.replies=[]; byId.set(p.id,p);
  }
  for (const reply of replies) {
    const post = byId.get(reply.post);
    if (!post) continue;
    const occurred=eventMillis(reply.date);
    post.lastActivityAt=Math.max(post.lastActivityAt,occurred);
    if (occurred>=cutoff && occurred<=now) {
      if (!participants.has(post.id)) participants.set(post.id,new Set());
      participants.get(post.id).add(reply.owner ?? "seed:"+reply.author);
    }
    if (!reply.parent) {
      answerIds.add(reply.id);
      const vote = votes.get(reply.id);
      reply.helpfulCount = Number(vote?.count ?? 0);
      reply.markedHelpful = Number(vote?.mine ?? 0) === 1;
    }
    delete reply.post;
    reply.attachment=parseStoredJson(reply.attachment);
    post.replies.push(publicItem(reply,actor));
  }
  for (const p of posts) {
    if (!answerIds.has(p.accepted)) p.accepted=null;
    p.recentParticipants=participants.get(p.id)?.size ?? 0;
  }
  // 按传入的顺序（最近活跃）返回，翻页时不打乱。
  return ids.map(id=>byId.get(id)).filter(Boolean);
}

export function parseStoredJson(value) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export function textField(input, key, max) {
  const value = input[key];
  if (typeof value !== "string" || !value.trim() || [...value].length>max) throw new Problem(400,"请检查填写内容和字数。");
  return value.trim();
}

export function reference(value, items) {
  if (value == null || value === "") return null;
  if (!items.some(item=>item.id === value)) throw new Problem(400,"请选择已有圈子或资料。");
  return value;
}

// #226 非成员读不到私密圈的帖子，按不存在处理，不暴露帖子是否存在。
export async function getPost(db,id,actor) {
  const post=await db.prepare(`SELECT p.id,p.type,p.owner,p.locked,p.circle FROM posts p
    WHERE p.id=? AND p.decision='allow' AND ${circleVisible("p")}`).bind(id,actor.id).first();
  if (!post) throw new Problem(404,"帖子暂时不可查看。");
  return post;
}
