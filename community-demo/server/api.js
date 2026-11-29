import { getPost, Problem, ready, reference, seed, snapshot, textField } from "./storage.js";
import { moderate } from "./moderate.js";

function json(data,status=200) {
  return Response.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}

async function identity(request, env) {
  const id=request.headers.get("oai-authenticated-user-id"), email=request.headers.get("oai-authenticated-user-email");
  if (!id || !email) return null;
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("yimen-campus/"+id));
  const key=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  const listed = entry => (entry || "").split(",").some(x=>x.trim().toLowerCase()===email.trim().toLowerCase());
  const role=listed(env.COMMUNITY_MENTORS) ? "mentor" : listed(env.COMMUNITY_DEVELOPERS) ? "dev" : "member";
  return {id:key,name:"同学·"+key.slice(0,8),role,reviewer:listed(env.COMMUNITY_REVIEWERS)};
}

async function payload(request) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) throw new Problem(403,"请在社区页面提交。");
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") throw new Problem(415,"需要 JSON 数据。");
  const reader=request.body?.getReader(), parts=[];
  let size=0;
  if (!reader) throw new Problem(400,"提交内容为空。");
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size>32768) {await reader.cancel();throw new Problem(413,"提交内容过长。");}
    parts.push(value);
  }
  let data;
  try {data=JSON.parse(await new Blob(parts).text());} catch {throw new Problem(400,"无法读取提交内容。");}
  if (!data || typeof data!=="object" || Array.isArray(data)) throw new Problem(400,"请检查提交内容。");
  return data;
}

async function allowance(db, id) {
  const window=Math.floor(Date.now()/60000);
  const {count}=await db.prepare(`INSERT INTO limits(owner,window,count) VALUES(?,?,1) ON CONFLICT(owner) DO UPDATE SET
    count=CASE WHEN limits.window=excluded.window THEN limits.count+1 ELSE 1 END, window=excluded.window RETURNING count`).bind(id,window).first();
  if (count>24) throw new Problem(429,"发言较频繁，请稍后再试。");
}

async function write(db,actor,data,post) {
  const token=textField(data,"token",128);
  const previous=post
    ? db.prepare("SELECT id,decision,reason FROM replies WHERE owner=? AND post=? AND token=?").bind(actor.id,post.id,token)
    : db.prepare("SELECT id,decision,reason FROM posts WHERE owner=? AND token=?").bind(actor.id,token);
  const known=await previous.first();
  if (known) return known;
  await allowance(db,actor.id);
  const body=textField(data,"body",post ? 1200 : 4000);
  const title=post ? "" : textField(data,"title",90);
  const resource=reference(data.resource,seed.resources);
  const verdict=moderate(title,body);
  if (verdict.decision==="revise") throw new Problem(422,verdict.reason);
  const id=(post?"r-":"p-")+crypto.randomUUID(), date=new Date().toISOString();
  const base=[id,actor.role,actor.name,actor.id,date,body,resource,token,verdict.decision,verdict.reason];
  let insert;
  if (post) {
    const parent=data.parent ?? null;
    if (parent!==null && (typeof parent!=="string" || !await db.prepare(
      "SELECT id FROM replies WHERE id=? AND post=? AND decision='allow'").bind(parent,post.id).first())) throw new Problem(404,"回复对象不存在。");
    insert=db.prepare(`INSERT INTO replies(id,author,author_name,owner,date,body,resource,token,decision,reason,post,parent)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,post,token) DO NOTHING`).bind(...base,post.id,parent);
  } else {
    const type=textField(data,"type",32);
    if (!Object.hasOwn(seed.types,type)) throw new Problem(400,"请选择内容类型。");
    if (seed.types[type].role && actor.role!==seed.types[type].role) throw new Problem(403,"当前账号不能发布此类型。");
    insert=db.prepare(`INSERT INTO posts(id,author,author_name,owner,date,body,resource,token,decision,reason,title,type,circle)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,token) DO NOTHING`).bind(...base,title,type,reference(data.circle,seed.circles));
  }
  const [,result]=await db.batch([insert,previous]);
  return result.results[0];
}

async function moderateQueue(db, actor, id, data) {
  if (!actor?.reviewer) throw new Problem(403,"仅限审核人员。");
  if (!id) return (await db.prepare(`SELECT id,title,body,reason FROM posts WHERE decision='review'
    UNION ALL SELECT r.id,p.title,r.body,r.reason FROM replies r JOIN posts p ON p.id=r.post WHERE r.decision='review'
    LIMIT 100`).all()).results;
  if (!["allow","revise"].includes(data.verdict)) throw new Problem(400,"请选择审核结果。");
  const table=id.startsWith("r-") ? "replies" : "posts";
  const reason=data.verdict==="allow" ? "复核通过。" : "请补充依据或遮盖可识别个人的信息后重新发表。";
  const result=await db.prepare(`UPDATE ${table} SET decision=?,reason=?,reviewed=1 WHERE id=? AND decision='review'`)
    .bind(data.verdict,reason,id).run();
  if (!result.meta.changes) throw new Problem(409,"此项已处理或不存在。");
  return {decision:data.verdict};
}

export async function api(request,env) {
  try {
    const path=new URL(request.url).pathname, db=env.DB;
    const actor=await identity(request,env);
    const review=/^\/api\/community\/review(?:\/([pr]-[\w-]+))?$/.exec(path);
    if (request.method==="GET" && path==="/api/community") {
      await ready(db); return json(await snapshot(db,actor));
    }
    if (request.method==="GET" && review && !review[1]) return json(await moderateQueue(db,actor));
    if (request.method!=="POST") throw new Problem(404,"接口不存在。");
    if (!actor) throw new Problem(401,"使用 ChatGPT 登录后即可发言。");
    const data=await payload(request);
    await ready(db);
    if (review?.[1]) return json(await moderateQueue(db,actor,review[1],data));
    if (path==="/api/community/posts") return json(await write(db,actor,data),201);
    const match=/^\/api\/community\/posts\/([\w-]+)\/(replies|save|accept)$/.exec(path);
    if (!match) throw new Problem(404,"接口不存在。");
    const post=await getPost(db,match[1]);
    if (match[2]==="replies") return json(await write(db,actor,data,post),201);
    if (match[2]==="save") {
      if (typeof data.saved!=="boolean") throw new Problem(400,"请选择收藏状态。");
      await db.prepare(data.saved?"INSERT OR IGNORE INTO saves(owner,post) VALUES(?,?)":"DELETE FROM saves WHERE owner=? AND post=?")
        .bind(actor.id,post.id).run();
      return json({saved:data.saved});
    }
    if (post.type!=="question" || post.owner!==actor.id) throw new Problem(403,"只有提问者能采纳回答。");
    const answer=textField(data,"replyId",128);
    const result=await db.prepare(`UPDATE posts SET accepted=? WHERE id=? AND EXISTS
      (SELECT 1 FROM replies WHERE id=? AND post=? AND parent IS NULL AND decision='allow' AND owner IS NOT ?)`)
      .bind(answer,post.id,answer,post.id,actor.id).run();
    if (!result.meta.changes) throw new Problem(400,"请选择其他同学在本帖中的公开回答。");
    return json({accepted:answer});
  } catch (error) {
    if (error instanceof Problem) return json({error:error.message},error.status);
    console.error("Community storage request failed", error.name);
    return json({error:"社区暂时未连接，请稍后重试。"},503);
  }
}
