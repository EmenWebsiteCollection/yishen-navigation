import seed from "./seed.json" with { type: "json" };

export { seed };
const initialized = new WeakMap();

// The complete public sample set is inserted in one transaction, independently of schema migrations.
async function seedIfEmpty(db) {
  const sample = seed.posts.at(-1).id;
  if (await db.prepare("SELECT id FROM posts WHERE id=?").bind(sample).first()) return;
  const statements = [];
  for (const p of [...seed.posts].reverse()) {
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

export async function ready(db) {
  if (!initialized.has(db)) initialized.set(db,seedIfEmpty(db).catch(error => {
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
const visibleFields = "id, author, author_name AS authorName, owner, COALESCE(published,date) AS date, body, resource";
function eventMillis(value) {
  const legacy = /^(\d+)月(\d+)日$/.exec(value);
  if (!legacy) return Date.parse(value);
  return Date.UTC(seed.seedYear, Number(legacy[1]) - 1, Number(legacy[2])) - 8 * 3600000;
}

function publicItem(item, actor) {
  if (item.owner) item.date = new Intl.DateTimeFormat("zh-CN",{
    timeZone:"Asia/Shanghai",month:"long",day:"numeric"
  }).format(new Date(item.date));
  item.owner = actor && actor.id === item.owner ? actor.id : null;
  return item;
}

export async function snapshot(db, actor, access) {
  const reads = [
    db.prepare(`SELECT ${visibleFields},type,title,circle,policy,accepted,pinned FROM posts WHERE decision='allow' ORDER BY rowid DESC`),
    db.prepare(`${publicReplies} SELECT ${visibleFields},post,parent FROM replies
      WHERE id IN (SELECT id FROM public_replies) ORDER BY rowid`),
  ];
  if (actor) reads.push(
    db.prepare("SELECT post FROM saves WHERE owner=?").bind(actor.id),
    db.prepare(`${publicReplies}
      SELECT id,id AS post,title,body,type,circle,resource,policy,NULL AS parent,decision,reason,date FROM posts
      WHERE owner=? AND (decision!='allow' OR reviewed=1)
      UNION ALL
      SELECT r.id,r.post,CASE WHEN p.decision='allow' THEN p.title ELSE '帖子不可查看' END,
        r.body,'reply',NULL,r.resource,NULL,r.parent,
        CASE WHEN r.decision IN ('review','allow') AND (p.decision!='allow' OR
          (r.parent IS NOT NULL AND r.parent NOT IN (SELECT id FROM public_replies))) THEN 'closed'
          ELSE r.decision END,r.reason,r.date
      FROM replies r JOIN posts p ON r.post=p.id
      WHERE r.owner=? AND (r.decision!='allow' OR r.reviewed=1)
      ORDER BY date DESC LIMIT 100`).bind(actor.id,actor.id)
  );
  const [posts,replies,saved,notices] = (await db.batch(reads)).map(query => query.results);
  const byId = new Map(), answerIds = new Set();
  const now = Date.now(), cutoff = now - 7 * 86400000;
  const participants = new Map();
  for (const p of posts) {
    p.publishedAt=eventMillis(p.date); p.lastActivityAt=p.publishedAt;
    publicItem(p,actor); p.policy=parsePolicy(p.policy); p.pinned=Boolean(p.pinned); p.replies=[]; byId.set(p.id,p);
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
    delete reply.post; post.replies.push(publicItem(reply,actor));
  }
  for (const p of posts) {
    if (!answerIds.has(p.accepted)) p.accepted=null;
    p.recentParticipants=participants.get(p.id)?.size ?? 0;
  }
  return {profiles:seed.profiles,types:seed.types,resources:seed.resources,circles:seed.circles,posts,
    user:actor ? {id:actor.id,name:actor.name,phoneVerified:Boolean(access)} : null,role:actor?.role ?? "member",
    authMode:"sites",canReview:actor?.reviewer ?? false,saved:(saved ?? []).map(x=>x.post).filter(id=>byId.has(id)),
    notices:(notices ?? []).map(item=>({...item,policy:parsePolicy(item.policy)}))};
}

export function parsePolicy(value) {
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
  const post=await db.prepare("SELECT id,type,owner FROM posts WHERE id=? AND decision='allow'").bind(id).first();
  if (!post) throw new Problem(404,"帖子暂时不可查看。");
  return post;
}
