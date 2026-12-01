import seed from "./seed.json" with { type: "json" };

export { seed };
const initialized = new WeakMap();
export const circleNameKey = name => name.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}]/gu, "");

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
export const profileColumns = 'public_id AS id,handle,display_name AS name,avatar_key AS "avatarKey"';

const avatarPath = key => key ? "/api/community/avatars/" + key : null;

export function profileView(record) {
  const {id,handle,name,avatarKey} = record;
  return {id,handle,name,avatarUrl:avatarPath(avatarKey)};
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
function eventMillis(value) {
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

export async function snapshot(db, actor, access, authMode) {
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

  const reads = [
    db.prepare(`SELECT ${visibleFields("p")},p.type,p.title,p.circle,p.policy,p.accepted,p.locked,p.pinned,p.attachment
      FROM posts p LEFT JOIN community_profiles a ON a.owner=p.owner
      WHERE p.decision='allow' ORDER BY p.date DESC,p.id`),
    db.prepare(`${publicReplies} SELECT ${visibleFields("r")},r.post,r.parent,r.attachment
      FROM replies r LEFT JOIN community_profiles a ON a.owner=r.owner
      WHERE r.id IN (SELECT id FROM public_replies) ORDER BY r.date,r.id`),
    db.prepare("SELECT id,name,description FROM circles ORDER BY owner IS NOT NULL,id"),
    db.prepare("SELECT post FROM saves WHERE owner=?").bind(actor.id),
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
      ORDER BY date DESC LIMIT 100`).bind(actor.id,actor.id)
  ];
  const [posts,replies,storedCircles,saved,notices] = (await db.batch(reads)).map(query => query.results);
  const byId = new Map(), answerIds = new Set();
  const now = Date.now(), cutoff = now - 7 * 86400000;
  const participants = new Map();
  for (const p of posts) {
    p.publishedAt=eventMillis(p.date); p.lastActivityAt=p.publishedAt;
    publicItem(p,actor); p.policy=parseStoredJson(p.policy); p.attachment=parseStoredJson(p.attachment);
    p.pinned=Boolean(p.pinned); p.replies=[]; byId.set(p.id,p);
  }
  for (const reply of replies) {
    const post = byId.get(reply.post);
    const occurred=eventMillis(reply.date);
    post.lastActivityAt=Math.max(post.lastActivityAt,occurred);
    if (occurred>=cutoff && occurred<=now) {
      if (!participants.has(post.id)) participants.set(post.id,new Set());
      participants.get(post.id).add(reply.owner ?? "seed:"+reply.author);
    }
    if (!reply.parent) answerIds.add(reply.id);
    delete reply.post;
    reply.attachment=parseStoredJson(reply.attachment);
    post.replies.push(publicItem(reply,actor));
  }
  for (const p of posts) {
    if (!answerIds.has(p.accepted)) p.accepted=null;
    p.recentParticipants=participants.get(p.id)?.size ?? 0;
  }
  const circles = storedCircles.map(circle => circleView(circle, authMode === "preview"));
  return {...session,resources:seed.resources,circles,posts,
    saved:saved.map(item=>item.post).filter(id=>byId.has(id)),
    notices:notices.map(item=>({...item,policy:parseStoredJson(item.policy)}))};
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

export async function getPost(db,id) {
  const post=await db.prepare("SELECT id,type,owner,locked FROM posts WHERE id=? AND decision='allow'").bind(id).first();
  if (!post) throw new Problem(404,"帖子暂时不可查看。");
  return post;
}
