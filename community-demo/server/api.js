import { safeWebUrl } from "../shared/content.js";
import { confirmCode, identity, issueCode, membership, requireMember, verifiedAfter } from "./membership.js";
import { moderate } from "./moderate.js";
import { dismissReport, handleContent, reviewItem, reviewQueue } from "./review.js";
import { getPost, Problem, publicReplies, ready, reference, seed, snapshot, textField } from "./storage.js";

function json(data,status=200) {
  return Response.json(data,{status,headers:{
    "Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin",
    "X-Content-Type-Options":"nosniff",
  }});
}

async function payload(request) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (request.headers.get("Origin") !== new URL(request.url).origin || (site && site !== "same-origin")) {
    throw new Problem(403,"请在社区页面提交。");
  }
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new Problem(415,"需要 JSON 数据。");
  }
  const maximum = 32768;
  if (Number(request.headers.get("Content-Length")) > maximum) throw new Problem(413,"提交内容过长。");
  const reader=request.body?.getReader(), parts=[];
  let size=0;
  if (!reader) throw new Problem(400,"提交内容为空。");
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size>maximum) {
      await reader.cancel().catch(()=>{});
      throw new Problem(413,"提交内容过长。");
    }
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
    count=CASE WHEN limits.window=excluded.window THEN min(limits.count+1,25) ELSE 1 END,
    window=excluded.window RETURNING count`).bind(id,window).first();
  if (count>24) throw new Problem(429,"操作较频繁，请稍后再试。");
}

function readPolicy(data) {
  if (data.policy == null) return null;
  const input=data.policy;
  if (typeof input!=="object" || Array.isArray(input)) throw new Problem(400,"请检查政策出处。");
  const school=textField(input,"school",60), department=textField(input,"department",60);
  const cohort=textField(input,"cohort",20), source=safeWebUrl(textField(input,"source",512),true);
  if (!source) throw new Problem(400,"政策出处请填写有效的 HTTPS 网页链接。");
  return {school,department,cohort,source};
}

async function write(db,actor,data,post) {
  await requireMember(db,actor);
  const token=textField(data,"token",128);
  const previous=post
    ? db.prepare("SELECT id,decision,reason FROM replies WHERE owner=? AND post=? AND token=?").bind(actor.id,post.id,token)
    : db.prepare("SELECT id,decision,reason FROM posts WHERE owner=? AND token=?").bind(actor.id,token);
  const known=await previous.first();
  if (known) return known;
  const body=textField(data,"body",post ? 1200 : 4000);
  const title=post ? "" : textField(data,"title",90);
  const resource=reference(data.resource,seed.resources);
  const policy=post ? null : readPolicy(data);
  const verdict=moderate(title,body,...Object.values(policy ?? {}));
  if (verdict.decision==="revise") throw new Problem(422,verdict.reason);
  const id=(post?"r-":"p-")+crypto.randomUUID(), date=new Date().toISOString();
  const reason=verdict.reason || "已提交人工审核，通过后公开。";
  const base=[id,actor.role,actor.name,actor.id,date,body,resource,token,reason];
  const grant="EXISTS (SELECT 1 FROM pilot_members WHERE owner=? AND verified_at>?)";
  const access=[actor.id,verifiedAfter()];
  let insert;
  if (post) {
    const parent=data.parent == null ? null : textField(data,"parent",128);
    insert=db.prepare(`${publicReplies} INSERT INTO replies(id,author,author_name,owner,date,body,resource,token,decision,reason,post,parent)
      SELECT ?,?,?,?,?,?,?,?,'review',?,?,?
      WHERE ${grant} AND EXISTS (SELECT 1 FROM posts WHERE id=? AND decision='allow')
        AND (? IS NULL OR ? IN (SELECT id FROM public_replies WHERE post=?))
      ON CONFLICT(owner,post,token) DO NOTHING`).bind(...base,post.id,parent,...access,post.id,parent,parent,post.id);
  } else {
    const type=textField(data,"type",32);
    if (!Object.hasOwn(seed.types,type)) throw new Problem(400,"请选择内容类型。");
    if (seed.types[type].role && actor.role!==seed.types[type].role) throw new Problem(403,"当前账号不能发布此类型。");
    insert=db.prepare(`INSERT INTO posts(id,author,author_name,owner,date,body,resource,token,decision,reason,title,type,circle,policy)
      SELECT ?,?,?,?,?,?,?,?,'review',?,?,?,?,? WHERE ${grant} ON CONFLICT(owner,token) DO NOTHING`)
      .bind(...base,title,type,reference(data.circle,seed.circles),policy ? JSON.stringify(policy) : null,...access);
  }
  const [,result]=await db.batch([insert,previous]);
  if (!result.results.length) throw new Problem(409,"发言资格或回复对象已变化，请刷新后再试。");
  return result.results[0];
}

async function postAction(db, actor, id, action, data) {
  if (["withdraw","hide","report"].includes(action)) return json(await handleContent(db,actor,id,action,data));
  const post=await getPost(db,id);
  if (action==="replies") return json(await write(db,actor,data,post),201);
  if (action==="save") {
    if (typeof data.saved!=="boolean") throw new Problem(400,"请选择收藏状态。");
    await db.prepare(data.saved?"INSERT OR IGNORE INTO saves(owner,post) VALUES(?,?)":"DELETE FROM saves WHERE owner=? AND post=?")
      .bind(actor.id,post.id).run();
    return json({saved:data.saved});
  }
  if (post.type!=="question" || post.owner!==actor.id) throw new Problem(403,"只有提问者能采纳回答。");
  const answer=textField(data,"replyId",128);
  const result=await db.prepare(`UPDATE posts SET accepted=? WHERE id=? AND decision='allow' AND EXISTS
    (SELECT 1 FROM replies WHERE id=? AND post=? AND parent IS NULL AND decision='allow' AND owner IS NOT ?)`)
    .bind(answer,post.id,answer,post.id,actor.id).run();
  if (!result.meta.changes) throw new Problem(400,"请选择其他同学在本帖中的公开回答。");
  return json({accepted:answer});
}

export async function api(request,env) {
  try {
    const path=new URL(request.url).pathname, db=env.DB;
    const actor=await identity(request,env);
    if (request.method==="GET" && path==="/api/community") {
      await ready(db);
      return json(await snapshot(db,actor,actor && await membership(db,actor.id)));
    }
    if (request.method==="GET" && path==="/api/community/review") return json(await reviewQueue(db,actor));
    if (request.method!=="POST") throw new Problem(404,"接口不存在。");
    if (!actor) throw new Problem(401,"请先登录社区。");
    const review=/^\/api\/community\/review\/([pr]-[\w-]+)$/.exec(path);
    const report=/^\/api\/community\/reports\/([\w-]+)\/dismiss$/.exec(path);
    const match=/^\/api\/community\/posts\/([\w-]+)\/(replies|save|accept|withdraw|hide|report)$/.exec(path);
    const root="/api/community";
    if (!review && !report && !match && !["posts","verify","invite"].some(route=>path===root+"/"+route)) {
      throw new Problem(404,"接口不存在。");
    }
    const data=await payload(request);
    await allowance(db,actor.id);
    await ready(db);
    if (path===root+"/verify") return json(await confirmCode(db,actor,data));
    if (path===root+"/invite") return json(await issueCode(db,actor,data));
    if (review) return json(await reviewItem(db,actor,review[1],data));
    if (report) return json(await dismissReport(db,actor,report[1]));
    if (path===root+"/posts") return json(await write(db,actor,data),201);
    return await postAction(db,actor,match[1],match[2],data);
  } catch (error) {
    if (error instanceof Problem) return json({error:error.message},error.status);
    console.error("Community storage request failed", error.name);
    return json({error:"社区暂时未连接，请稍后重试。"},503);
  }
}
