import { attachmentLimit, safeWebUrl } from "../shared/content.js";
import { accountNumbersEnabled, ownAccountNumbers } from "./account-numbers.js";
import { checkTopicPublication, closeTopicRound, openTopicRound, readTopicBoard, readTopicThread, selectTopic, supportTopic } from "./topics.js";
import { discardAttachment, downloadAttachment, inspectAttachment } from "./attachments.js";
import { evidenceLimit, findIdentity, identityEvidence, identityGroups, identityQueue, identityStatus, lookupIdentity,
  reviewIdentity, submitIdentity, useIdentityInvitation } from "./identity-applications.js";
import { activeMember, batchInvitations, confirmCode, identity, issueCode, memberBindings, membership, mentorPilotStatus, requireMember } from "./membership.js";
import { navigationOtpUrl, navigationSession, signInWithNavigation, signOutOfNavigation, verifyNavigationOtp, withNavigationCookies } from "./navigation-auth.js";
import { addPublicWorkLinks, publicationResource, publicNavigationWorks } from "./navigation-works.js";
import { moderate, priorityReviewPrefix, riskReviewPrefix } from "./moderate.js";
import { screenPublication } from "./publication-screen.js";
import { avatarLimit, editProfile, readAvatar, readProfile, saveAvatar } from "./profiles.js";
import { dismissReport, handleContent, ownReports, reviewItem, reviewQueue } from "./review.js";
import { circleMembers, joinCircle, leaveCircle, manageCircle, moderationScope } from "./circles.js";
import { circleNameKey, circleView, circleVisible, getPost, linkedWorkPosts, ownProfile, parseStoredJson, postPage, postsAfter, Problem, publicReplies, readCursor, readThread, ready, reference, seed, snapshot, textField } from "./storage.js";
import { communityWorkId } from "../../shared/community-work.js";

const root = "/api/community";
const jsonLimit = 32768;
const contentType = request => request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();

function json(data,status=200) {
  return Response.json(data,{status,headers:{
    "Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin",
    "X-Content-Type-Options":"nosniff",
  }});
}

function requireSameOrigin(request) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (request.headers.get("Origin") !== new URL(request.url).origin || (site && site !== "same-origin")) {
    throw new Problem(403,"请在社区页面提交。");
  }
}

async function bodyBlob(request, maximum) {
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
  return new Blob(parts);
}

function readJson(body) {
  let data;
  try {data=JSON.parse(body);} catch {throw new Problem(400,"无法读取提交内容。");}
  if (!data || typeof data!=="object" || Array.isArray(data)) throw new Problem(400,"请检查提交内容。");
  return data;
}

async function payload(request) {
  requireSameOrigin(request);
  if (contentType(request) !== "application/json") throw new Problem(415,"需要 JSON 数据。");
  return readJson(await (await bodyBlob(request,jsonLimit)).text());
}

async function attachmentPayload(request) {
  const body = await bodyBlob(request,attachmentLimit + 65536);
  const response = new Response(body,{headers:{"Content-Type":request.headers.get("Content-Type")}});
  let form;
  try { form = await response.formData(); } catch { throw new Problem(400,"无法读取发言附件。"); }
  const entry = form.get("content"), files = form.getAll("attachment");
  if (typeof entry !== "string" || form.getAll("content").length !== 1 || files.length !== 1 || !(files[0] instanceof File)) {
    throw new Problem(400,"每条发言可上传一个文件。");
  }
  if (new TextEncoder().encode(entry).length>jsonLimit) throw new Problem(413,"提交内容过长。");
  return {data:readJson(entry), file:files[0]};
}

async function allowance(db, id) {
  const window=Math.floor(Date.now()/60000);
  const {count}=await db.prepare(`INSERT INTO limits(owner,"window",count) VALUES(?,?,1) ON CONFLICT(owner) DO UPDATE SET
    count=CASE WHEN limits."window"<>excluded."window" THEN 1 WHEN limits.count<25 THEN limits.count+1 ELSE 25 END,
    "window"=excluded."window" RETURNING count`).bind(id,window).first();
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

// 在写入事务内复核近 24 小时的待办。同账号风险写入借用已存在的限频行串行，
// 这样并发提交也按成功保存的记录计数，重复提交沿用原记录。
const recentRisk = `SELECT COUNT(*) FROM (
  SELECT id FROM posts WHERE owner=? AND date>=? AND decision='review' AND (reason LIKE ? OR reason LIKE ?)
  UNION ALL
  SELECT id FROM replies WHERE owner=? AND date>=? AND decision='review' AND (reason LIKE ? OR reason LIKE ?)
  LIMIT 2
) recent`;

function publicationReason(verdict,actor,date) {
  if (verdict.decision !== "review" || verdict.priority) return {statement:"?",values:[verdict.reason]};
  const cutoff = new Date(Date.parse(date)-86_400_000).toISOString();
  const history = [actor.id,cutoff,riskReviewPrefix+"%",priorityReviewPrefix+"%"];
  return {statement:`CASE WHEN (${recentRisk}) >= 2 THEN ? ELSE ? END`,
    values:[...history,...history,priorityReviewPrefix+"近 24 小时多次待复核；"+verdict.reason.slice(riskReviewPrefix.length),verdict.reason]};
}

async function write(db,actor,data,post,file,env) {
  const store = env.ATTACHMENTS;
  const token=textField(data,"token",128);
  const previous=post
    ? db.prepare("SELECT id,decision,reason FROM replies WHERE owner=? AND post=? AND token=?").bind(actor.id,post.id,token)
    : db.prepare("SELECT id,decision,reason FROM posts WHERE owner=? AND token=?").bind(actor.id,token);
  const known=await previous.first();
  if (known) return known;
  if (post?.locked) throw new Problem(409,lockNotice[post.locked]);
  const body=textField(data,"body",post ? 1200 : 4000);
  const title=post ? "" : textField(data,"title",90);
  const resource=await publicationResource(env,data.resource,seed.resources);
  const policy=post ? null : readPolicy(data);
  const attachment=file ? await inspectAttachment(file) : null;
  const verdict=await screenPublication({
    title,body,metadata:[attachment?.name ?? "",...Object.values(policy ?? {})],
  });
  if (verdict.decision==="revise") throw new Problem(422,verdict.reason);
  const id=(post?"r-":"p-")+crypto.randomUUID(), date=new Date().toISOString();
  const author=await ownProfile(db,actor);
  const considerHistory=verdict.decision==="review" && !verdict.priority;
  const reasonSql=considerHistory ? `CASE WHEN (${recentRisk}) >= 2 THEN ? ELSE ? END` : "?";
  const cutoff=new Date(Date.parse(date)-86_400_000).toISOString();
  const history=[actor.id,cutoff,riskReviewPrefix+"%",priorityReviewPrefix+"%"];
  const reasons=considerHistory
    ? [...history,...history,priorityReviewPrefix+"近 24 小时多次待复核；"+verdict.reason.slice(riskReviewPrefix.length),verdict.reason]
    : [verdict.reason];
  const base=[id,actor.role,author.name,actor.id,date,body,resource,token,verdict.decision,...reasons];
  const publishedAt=verdict.decision==="allow" ? date : null;
  const material=attachment ? JSON.stringify(attachment) : null;
  const access=memberBindings(actor);
  let insert, topic;
  if (post) {
    const parent=data.parent == null ? null : textField(data,"parent",128);
    insert=db.prepare(`${publicReplies} INSERT INTO replies(id,author,author_name,owner,date,body,resource,token,decision,reason,post,parent,attachment,published)
      SELECT ?,?,?,?,?,?,?,?,?,${reasonSql},?,?,?,?
      WHERE ${activeMember} AND EXISTS (SELECT 1 FROM posts p WHERE p.id=? AND p.decision='allow' AND p.locked IS NULL
          AND ${circleVisible("p")})
        AND (CAST(? AS text) IS NULL OR ? IN (SELECT id FROM public_replies WHERE post=?))
      ON CONFLICT(owner,post,token) DO NOTHING`).bind(...base,post.id,parent,material,publishedAt,...access,post.id,actor.id,parent,parent,post.id);
  } else {
    const type=textField(data,"type",32);
    if (!Object.hasOwn(seed.types,type)) throw new Problem(400,"请选择内容类型。");
    if (seed.types[type].role && actor.role!==seed.types[type].role) throw new Problem(403,"当前账号不能发布此类型。");
    const circle = data.circle == null || data.circle === "" ? null : textField(data,"circle",64);
    // #226 公开圈所有试点成员都能发帖（与改动前一致）；私密圈只有成员能发帖，非成员按圈子不存在处理。
    const visibleCircle=`(CAST(? AS text) IS NULL OR EXISTS (SELECT 1 FROM circles c WHERE c.id=? AND (c.visibility='public'
      OR EXISTS (SELECT 1 FROM circle_members m WHERE m.circle=c.id AND m.owner=?))))`;
    const circleKeys=[circle,circle,actor.id];
    if (circle && !await db.prepare(`SELECT 1 AS ok WHERE ${visibleCircle}`).bind(...circleKeys).first()) {
      throw new Problem(400,"请选择已有圈子。");
    }
    topic=checkTopicPublication(actor,data,type);
    const condition=topic?.round
      ? "AND EXISTS (SELECT 1 FROM topic_rounds WHERE id=? AND closed=0)"
      : topic?.answer
        ? "AND EXISTS (SELECT 1 FROM posts WHERE id=? AND type='discussion' AND decision='allow' AND topic_round IS NOT NULL AND topic_selected=1)"
        : "";
    const extra=topic ? [topic.round,topic.answer] : [];
    const targets=topic ? [topic.round ?? topic.answer] : [];
    insert=db.prepare(`INSERT INTO posts(id,author,author_name,owner,date,body,resource,token,decision,reason,title,type,circle,policy,attachment,published
        ${topic ? ",topic_round,answers_topic" : ""})
      SELECT ?,?,?,?,?,?,?,?,?,${reasonSql},?,?,?,?,?,?${topic ? ",?,?" : ""}
      WHERE ${activeMember} AND ${visibleCircle} ${condition} ON CONFLICT(owner,token) DO NOTHING`)
      .bind(...base,title,type,circle,policy ? JSON.stringify(policy) : null,material,publishedAt,...extra,...access,...circleKeys,...targets);
  }
  if (attachment) {
    if (!store) throw new Problem(503,"附件存储暂未连接。");
    try {
      await store.put(id,new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      await discardAttachment(store,id);
      throw error;
    }
  }
  let published;
  try {
    const statements=verdict.decision==="review"
      ? [db.prepare("UPDATE limits SET count=count WHERE owner=?").bind(actor.id),insert,previous]
      : [insert,previous];
    const result=(await db.batch(statements)).at(-1);
    published=result.results[0];
  } catch (error) {
    if (!attachment) throw error;
    let committed;
    try { committed=await previous.first(); } catch { /* Retain the upload until the database state is known. */ }
    if (committed !== undefined && committed?.id!==id) await discardAttachment(store,id);
    if (committed) return committed;
    throw error;
  }
  if (attachment && published?.id!==id) await discardAttachment(store,id);
  if (!published) throw new Problem(409,topic
    ? "征集已结束，或选题资格已变化，请刷新后再试。" : "发言资格或回复对象已变化，请刷新后再试。");
  return published;
}

async function editPost(db,actor,id,data) {
  const post = await db.prepare(`SELECT type,title,body,policy,attachment,decision,reason FROM posts
    WHERE id=? AND owner=? AND decision IN ('allow','review')`).bind(id,actor.id).first();
  if (!post) throw new Problem(404,"当前帖子无法编辑。");
  if (seed.types[post.type]?.role && seed.types[post.type].role !== actor.role) {
    throw new Problem(403,"当前账号不能编辑此类型。");
  }
  const title = textField(data,"title",90), body = textField(data,"body",4000);
  const existingPolicy = parseStoredJson(post.policy);
  const policy = seed.types[post.type]?.role ? existingPolicy : readPolicy(data);
  if (post.title === title && post.body === body && JSON.stringify(existingPolicy) === JSON.stringify(policy)) {
    return {id,decision:post.decision,reason:post.reason};
  }
  if (post.decision !== "allow" || data.original?.title !== post.title || data.original?.body !== post.body ||
      JSON.stringify(data.original?.policy ?? null) !== JSON.stringify(existingPolicy)) {
    throw new Problem(409,"帖子已更新或正在复核，请重新打开后再编辑。");
  }
  const verdict = await screenPublication({title,body,
    metadata:[parseStoredJson(post.attachment)?.name ?? "",...Object.values(policy ?? {})]});
  if (verdict.decision === "revise") throw new Problem(422,verdict.reason);
  const date = new Date().toISOString();
  const {statement,values} = publicationReason(verdict,actor,date);
  const update = db.prepare(`UPDATE posts SET title=?,body=?,policy=?,decision=?,reason=${statement},reviewed=0,
    date=CASE WHEN ?='review' THEN ? ELSE date END
    WHERE id=? AND owner=? AND decision='allow' AND title=? AND body=? AND policy IS NOT DISTINCT FROM ? AND ${activeMember}
    RETURNING id,decision,reason`)
    .bind(title,body,policy ? JSON.stringify(policy) : null,verdict.decision,...values,verdict.decision,date,id,actor.id,
      post.title,post.body,post.policy,...memberBindings(actor));
  const result = verdict.decision === "review" ? (await db.batch([
    db.prepare("UPDATE limits SET count=count WHERE owner=?").bind(actor.id),update,
  ])).at(-1).results[0] : await update.first();
  if (!result) throw new Problem(409,"帖子已更新或资格有变动，请刷新后重试。");
  return result;
}

async function createCircle(db,actor,data) {
  const name = textField(data,"name",30).normalize("NFKC").replace(/[\s\p{Cf}]+/gu," ").trim();
  const key = circleNameKey(name);
  if ([...key].length < 2 || [...name].length > 30) throw new Problem(400,"圈子名称请填写 2 到 30 个字。");
  const description = data.description == null || (typeof data.description === "string" && !data.description.trim())
    ? "" : textField(data,"description",120);
  const verdict = moderate(name,description);
  if (verdict.decision !== "allow") throw new Problem(422,verdict.reason);

  const visibility = data.visibility == null ? "public" : data.visibility;
  if (!["public","private"].includes(visibility)) throw new Problem(400,"请选择公开或私密。");

  const id = "c-" + crypto.randomUUID();
  // #226 建圈人同时成为圈主，写在同一个事务里。
  const [inserted] = await db.batch([
    db.prepare(`INSERT INTO circles(id,name,name_key,description,owner,visibility)
      SELECT ?,?,?,?,?,? WHERE ${activeMember}
      ON CONFLICT(name_key) DO NOTHING RETURNING id,name,description,visibility`)
      .bind(id,name,key,description,actor.id,visibility,...memberBindings(actor)),
    db.prepare(`INSERT INTO circle_members(circle,owner,role,joined_at)
      SELECT id,owner,'owner',? FROM circles WHERE id=?`).bind(new Date().toISOString(),id),
  ]);
  const created = inserted.results[0];
  if (!created) {
    await requireMember(db,actor);
    throw new Problem(409,"已有同名圈子，可以直接进入讨论。");
  }
  return circleView({...created,role:"owner"});
}

const lockNotice = {author:"作者已关闭回复。", reviewer:"版务已关闭回复。"};

// 作者只在「开放」和「作者关闭」之间切换；审核员可以关闭任何帖子，也能重开作者关闭的帖子。
// 审核员的开关和流水在同一个条件和事务里写入，重复点击不会写出多余流水。
async function lockPost(db, actor, post, data) {
  if (typeof data.locked!=="boolean") throw new Problem(400,"请选择是否关闭回复。");
  // #226 全站审核员可处置任何帖子；圈主和版主只能处置本圈帖子。
  const reviewer=Boolean(await moderationScope(db,actor,post));
  if (!reviewer && post.owner!==actor.id) throw new Problem(403,"只有作者或版务能关闭回复。");
  if (!reviewer && !data.locked && post.locked==="reviewer") throw new Problem(403,"版务关闭的帖子只有版务能重新开放。");
  const next=data.locked ? (reviewer ? "reviewer" : "author") : null;
  const predicate=reviewer ? "id=? AND decision='allow' AND locked IS DISTINCT FROM ?"
    : "id=? AND decision='allow' AND " + (data.locked ? "locked IS NULL" : "locked='author'");
  const keys=reviewer ? [post.id,next] : [post.id];
  const update=db.prepare(`UPDATE posts SET locked=? WHERE ${predicate} RETURNING id`).bind(next,...keys);
  if (reviewer) {
    await db.batch([
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
        SELECT ?,id,?,?,?,? FROM posts WHERE ${predicate}`)
        .bind(crypto.randomUUID(),actor.id,data.locked ? "replies_locked" : "replies_unlocked",
          data.locked ? "关闭回复" : "重新开放回复",new Date().toISOString(),...keys),
      update,
    ]);
  } else {
    await update.run();
  }
  const current=await db.prepare("SELECT locked FROM posts WHERE id=? AND decision='allow'").bind(post.id).first();
  if (!current) throw new Problem(404,"帖子暂时不可查看。");
  return {locked:current.locked ?? null};
}

async function postAction(db, actor, id, action, data, store = null) {
  if (action==="withdraw" || action==="restore") return json(await handleContent(db,actor,id,action,data,store));
  if (action==="edit") return json(await editPost(db,actor,id,data));
  if (action==="hide" && !actor.reviewer) {
    // #226 圈主和版主下架本圈内容；跨圈或不属于圈子的帖子一律拒绝。
    const post=await getPost(db,id,actor);
    if (!await moderationScope(db,actor,post)) throw new Problem(403,"只能处置本圈内容。");
    return json(await handleContent(db,actor,id,action,data,store,{circle:post.circle}));
  }
  if (action==="hide") return json(await handleContent(db,actor,id,action,data,store));
  const post=await getPost(db,id,actor);
  if (action==="report") return json(await handleContent(db,actor,post.id,action,data,store));
  if (action==="lock") return json(await lockPost(db,actor,post,data));
  if (action==="save") {
    if (typeof data.saved!=="boolean") throw new Problem(400,"请选择收藏状态。");
    await db.prepare(data.saved?"INSERT INTO saves(owner,post) VALUES(?,?) ON CONFLICT(owner,post) DO NOTHING":"DELETE FROM saves WHERE owner=? AND post=?")
      .bind(actor.id,post.id).run();
    return json({saved:data.saved});
  }
  if (post.type!=="question" || post.owner!==actor.id) throw new Problem(403,"只有提问者能采纳回答。");
  // replyId 传空字符串表示取消采纳；已经没有采纳时也返回成功，重复点击不报错。
  if (data.replyId==="") {
    await db.prepare("UPDATE posts SET accepted=NULL WHERE id=? AND owner=? AND decision='allow'")
      .bind(post.id,actor.id).run();
    return json({accepted:null});
  }
  const answer=textField(data,"replyId",128);
  const result=await db.prepare(`UPDATE posts SET accepted=? WHERE id=? AND decision='allow' AND EXISTS
    (SELECT 1 FROM replies WHERE id=? AND post=? AND parent IS NULL AND decision='allow' AND owner IS DISTINCT FROM ?)`)
    .bind(answer,post.id,answer,post.id,actor.id).run();
  if (!result.meta.changes) throw new Problem(400,"请选择其他同学在本帖中的公开回答。");
  return json({accepted:answer});
}

export async function api(request,env) {
  try {
    const path=new URL(request.url).pathname, db=env.DB;
    const usesNavigation = env.COMMUNITY_AUTH === "supabase";
    const examples = !usesNavigation && env.YIMEN_PREVIEW_ACCOUNTS === "1";
    if (usesNavigation && request.method === "POST" && (path === root+"/login" || path === root+"/logout")) {
      if (new URL(request.url).protocol !== "https:") throw new Problem(400,"请通过 HTTPS 打开社区。");
      const fields = await payload(request);
      if (path === root+"/logout") return withNavigationCookies(json({signedOut:true}),await signOutOfNavigation(request,env));
      const cookies=fields.method==="otp" ? await verifyNavigationOtp(env,fields) : await signInWithNavigation(env,fields);
      return withNavigationCookies(json({signedIn:true}),cookies);
    }
    const readingSnapshot = request.method==="GET" && path===root;
    const session = usesNavigation ? await navigationSession(request,env,readingSnapshot) : null;
    const actor=await identity(request,env,session?.user);
    const groups=identityGroups(env);
    if (readingSnapshot) {
      const access = actor && await membership(db,actor);
      if (access && !usesNavigation) await ready(db,examples);
      const authMode = usesNavigation ? "supabase" : examples ? "preview" : "sites";
      const data=await snapshot(db,actor,access,authMode);
      data.canManageTopics=Boolean(access && actor.pilotMentor);
      if (actor && !session?.user?.is_anonymous && groups.length) data.identityGroups=groups;
      if (actor && accountNumbersEnabled(env) && !session?.user?.is_anonymous) {
        try { Object.assign(data.user,await ownAccountNumbers(db,env,actor,session?.user)); }
        catch { data.user.accountNumbersUnavailable=true; }
      }
      if (usesNavigation) data.navigationOtpUrl=navigationOtpUrl(env);
      return withNavigationCookies(json(await addPublicWorkLinks(env,data)),session?.cookies ?? []);
    }
    const identityPath=root+"/identity";
    if (path===identityPath || path.startsWith(identityPath+"/")) {
      if (!groups.length) throw new Problem(404,"身份核验暂未开放。");
      if (!actor || session?.user?.is_anonymous) throw new Problem(401,"请先登录依门账号。");
      const route=path.slice(identityPath.length);
      const application=/^\/applications\/([a-f0-9-]{36})(?:\/evidence\/([01]))?$/.exec(route);
      const invitation=/^\/invitations\/([a-f0-9-]{36})\/(accept|renew)$/.exec(route);
      if (request.method==="GET") {
        if (!route) return json(await identityStatus(db,actor));
        if (route==="/queue") return json(await identityQueue(db,actor,new URL(request.url).searchParams.get("view")==="recent"));
        if (application?.[2] != null) return await identityEvidence(db,actor,application[1],Number(application[2]));
        if (application) return json(await findIdentity(db,actor,application[1]));
      }
      if (request.method==="POST") {
        requireSameOrigin(request);
        await allowance(db,actor.id);
        if (!route) {
          if (contentType(request)!=="multipart/form-data") throw new Problem(415,"请上传认证截图。");
          const body=await bodyBlob(request,2*evidenceLimit+65536);
          let form;
          try { form=await new Response(body,{headers:{"Content-Type":request.headers.get("Content-Type")}}).formData(); }
          catch { throw new Problem(400,"无法读取认证材料。"); }
          const numbers=accountNumbersEnabled(env) ? await ownAccountNumbers(db,env,actor,session?.user) : null;
          return json(await submitIdentity(db,actor,groups,form,numbers));
        }
        if (route==="/lookup") return json(await lookupIdentity(db,actor,await payload(request),env));
        if (application && application[2]==null) return json(await reviewIdentity(db,actor,application[1],await payload(request)));
        if (invitation) return json(await useIdentityInvitation(db,actor,invitation[1],invitation[2]==="renew"));
      }
      throw new Problem(404,"身份核验接口不存在。");
    }
    const topicPath=root+"/topics";
    if (path===topicPath || path.startsWith(topicPath+"/")) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      if (!usesNavigation) await ready(db,examples);
      const topicRoute=/^\/posts\/([\w-]+?)(?:\/(support|select))?$/.exec(path.slice(topicPath.length));
      const roundRoute=/^\/rounds\/([\w-]+)\/close$/.exec(path.slice(topicPath.length));
      if (request.method==="GET") {
        if (path===topicPath) return json(await readTopicBoard(db,actor,new URL(request.url).searchParams));
        if (topicRoute && !topicRoute[2]) return json(await readTopicThread(db,actor,topicRoute[1]));
      }
      if (request.method==="POST") {
        const data=await payload(request);
        await allowance(db,actor.id);
        if (path===topicPath+"/rounds") return json(await openTopicRound(db,actor,data),201);
        if (roundRoute) return json(await closeTopicRound(db,actor,roundRoute[1]));
        if (topicRoute?.[2]==="support") return json(await supportTopic(db,actor,topicRoute[1],data));
        if (topicRoute?.[2]==="select") return json(await selectTopic(db,actor,topicRoute[1]));
      }
      throw new Problem(404,"话题征集接口不存在。");
    }
    if (request.method==="GET" && path==="/api/community/review") {
      const queue = await reviewQueue(db,actor);
      return json({...queue,mentorAccess:await mentorPilotStatus(db,env),accountNumbersEnabled:accountNumbersEnabled(env)});
    }
    // #228 分页：GET /posts 按最近活跃取更早的一页，GET /posts/<编号> 取单帖。
    // 参数按服务端分页的形状预留（sort、cursor、limit），暂时只支持 sort=active。
    const thread = /^\/api\/community\/posts\/([\w-]+)$/.exec(path);
    const work = path.startsWith(root+"/works/") ? communityWorkId(path.slice((root+"/works/").length)) : "";
    if (request.method==="GET" && work) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      const available = await publicNavigationWorks(env,[work]);
      const resource = available.get(work);
      if (!resource) throw new Problem(404,"这份导航作品暂时不可公开查看。");
      const posts = await linkedWorkPosts(db,actor,resource.id);
      return json(await addPublicWorkLinks(env,{work:resource,posts},available));
    }
    if (request.method==="GET" && (path===root+"/posts" || thread)) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      if (!usesNavigation) await ready(db,examples);
      if (thread) return json(await addPublicWorkLinks(env,await readThread(db,actor,thread[1])));
      const params = new URL(request.url).searchParams;
      if ((params.get("sort") ?? "active") !== "active") throw new Problem(400,"暂不支持这种排序。");
      const limit = Number(params.get("limit") ?? postPage.first);
      if (!Number.isInteger(limit) || limit<1 || limit>postPage.max) throw new Problem(400,"每页帖子数量超出范围。");
      return json(await addPublicWorkLinks(env,await postsAfter(db,actor,readCursor(params.get("cursor")),limit)));
    }
    const members = /^\/api\/community\/circles\/([\w-]+)\/members$/.exec(path);
    if (request.method==="GET" && members) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      if (!usesNavigation) await ready(db,examples);
      return json(await circleMembers(db,actor,members[1]));
    }
    if (request.method==="GET" && path===root+"/review/page") {
      const params = new URL(request.url).searchParams;
      return json(await reviewQueue(db,actor,{kind:params.get("queue") ?? "",rawCursor:params.get("cursor")}));
    }
    if (request.method==="GET" && path===root+"/reports/mine") {
      if (!actor) throw new Problem(401,"请先登录社区。");
      return json(await ownReports(db,actor));
    }
    const profile = /^\/api\/community\/profiles\/([a-f0-9-]{36})$/.exec(path);
    const avatar = /^\/api\/community\/avatars\/([a-f0-9-]{36})$/.exec(path);
    const attachment = /^\/api\/community\/posts\/([\w-]+)(?:\/replies\/([\w-]+))?\/attachment$/.exec(path);
    if (request.method==="GET" && (profile || avatar || attachment)) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      if (attachment) {
        await getPost(db,attachment[1],actor);
        return await downloadAttachment(db,env.ATTACHMENTS,attachment[1],attachment[2]);
      }
      return profile ? json(await readProfile(db,profile[1])) : await readAvatar(db,env.AVATARS,avatar[1]);
    }
    if (request.method!=="POST") throw new Problem(404,"接口不存在。");
    if (!actor) throw new Problem(401,"请先登录社区。");
    if (path===root+"/invite/batch") {
      return json(await batchInvitations(db,actor,await payload(request),env,()=>allowance(db,actor.id)));
    }
    if (path===root+"/profile/avatar") {
      requireSameOrigin(request);
      if (contentType(request) !== "image/png") {
        throw new Problem(415,"请上传处理后的 PNG 头像。");
      }
      await requireMember(db,actor);
      await allowance(db,actor.id);
      const bytes = new Uint8Array(await (await bodyBlob(request,avatarLimit)).arrayBuffer());
      return json(await saveAvatar(db,env.AVATARS,actor,bytes));
    }
    const review=/^\/api\/community\/review\/([pr]-[\w-]+)$/.exec(path);
    const report=/^\/api\/community\/reports\/([\w-]+)\/dismiss$/.exec(path);
    const match=/^\/api\/community\/posts\/([\w-]+)\/(replies|save|accept|lock|edit|withdraw|hide|restore|report)$/.exec(path);
    const circleAction=/^\/api\/community\/circles\/([\w-]+)\/(join|leave|manage)$/.exec(path);
    if (!review && !report && !match && !circleAction && !["posts","verify","invite","circles","profile"].some(route=>path===root+"/"+route)) {
      throw new Problem(404,"接口不存在。");
    }
    const publishing=path===root+"/posts" || match?.[2]==="replies";
    const withFile=publishing && contentType(request)==="multipart/form-data";
    if (withFile) {
      requireSameOrigin(request);
      await requireMember(db,actor);
      await allowance(db,actor.id);
    }
    const {data,file}=withFile ? await attachmentPayload(request) : {data:await payload(request)};
    if (!withFile) await allowance(db,actor.id);
    if (!usesNavigation) await ready(db,examples);
    if (path===root+"/verify") return json(await confirmCode(db,actor,data));
    if (path===root+"/invite") return json(await issueCode(db,actor,data,env));
    if (review) return json(await reviewItem(db,actor,review[1],data));
    if (report) return json(await dismissReport(db,actor,report[1]));
    // 下架和审核员关闭回复属于版务操作，审核员不必先加入试点。
    const moderating = actor.reviewer && ["hide","restore","lock"].includes(match?.[2]);
    if (!withFile && !moderating) await requireMember(db,actor);
    if (path===root+"/profile") return json(await editProfile(db,actor,data));
    if (path===root+"/circles") return json(await createCircle(db,actor,data),201);
    if (circleAction?.[2]==="join") return json(await joinCircle(db,actor,circleAction[1]));
    if (circleAction?.[2]==="leave") return json(await leaveCircle(db,actor,circleAction[1]));
    if (circleAction) return json(await manageCircle(db,actor,circleAction[1],data));
    if (publishing) {
      const post=match ? await getPost(db,match[1],actor) : null;
      return json(await write(db,actor,data,post,file,env),201);
    }
    return await postAction(db,actor,match[1],match[2],data,env.ATTACHMENTS);
  } catch (error) {
    if (error instanceof Problem) return json({error:error.message},error.status);
    console.error("Community storage request failed", error.name);
    return json({error:"社区暂时未连接，请稍后重试。"},503);
  }
}
