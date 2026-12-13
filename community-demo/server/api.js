import { attachmentLimit, safeWebUrl } from "../shared/content.js";
import { feedHighlights, incomingReplies, readFeed } from "./feed.js";
import { accountNumbersEnabled, ownAccountNumbers } from "./account-numbers.js";
import { activitiesPage, activityFields, activityPhoneVerified, changeActivityRegistration, readActivity } from "./activities.js";
import { identityNotifications } from "./identity-notifications.js";
import { checkTopicPublication, closeTopicRound, openTopicRound, readTopicBoard, readTopicThread, selectTopic, supportTopic } from "./topics.js";
import { discardAttachment, downloadAttachment, inspectAttachment } from "./attachments.js";
import { evidenceLimit, findIdentity, identityEvidence, identityGroups, identityQueue, identityStatus, lookupIdentity,
  reviewIdentity, submitIdentity, useIdentityInvitation } from "./identity-applications.js";
import { identityMailEnabled, requeueIdentityMail, retryIdentityMail, setMailPreference, viewIdentityMail, viewMailPreference } from "./identity-mail-queue.js";
import { activeMember, batchInvitations, confirmCode, identity, issueCode, memberBindings, decideRenewal, membership, membershipStatus, mentorPilotStatus, renewalQueue, renewalStatus, requestRenewal, requireMember } from "./membership.js";
import { navigationOtpUrl, navigationSession, signInWithNavigation, signOutOfNavigation, verifyNavigationOtp, withNavigationCookies } from "./navigation-auth.js";
import { addPublicWorkLinks, publicationResource, publicNavigationWorks } from "./navigation-works.js";
import { moderate, priorityReviewPrefix, riskReviewPrefix } from "./moderate.js";
import { acceptedNotification, listNotifications, moderationNotification, readNotifications, replyNotification, unreadNotifications } from "./notifications.js";
import { screenPublication } from "./publication-screen.js";
import { avatarLimit, editProfile, readAvatar, readProfile, saveAvatar } from "./profiles.js";
import { dismissReport, handleContent, ownReports, reviewItem, reviewQueue } from "./review.js";
import { markHelpful } from "./helpful.js";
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

// 附件存储随环境下发（env.ATTACHMENTS）；手机核验只在发布活动时需要，缺省视为未核验。
async function write(db,actor,data,post,file,env,phoneVerified=false) {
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
  const id=(post?"r-":"p-")+crypto.randomUUID();
  // 回复的时间戳按毫秒生成，同一毫秒内连发两条会让「按时间」排序退化成按随机 id；
  // 这里保证同一帖子的回复时间严格递增，创建顺序即展示顺序。
  let date=new Date().toISOString();
  if (post) {
    const previous=await db.prepare("SELECT MAX(date) AS last FROM replies WHERE post=?").bind(post.id).first();
    const last=previous?.last ? Date.parse(previous.last) : NaN;
    if (Number.isFinite(last) && last >= Date.parse(date)) date=new Date(last+1).toISOString();
  }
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
  let insert, activity, topic;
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
    if (type==="activity") activity=activityFields(data,phoneVerified);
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
    // #303 直接公开的回复在同一事务里通知对方；重复提交时插入被跳过，新编号查不到回复，也就不会重复通知。
    const notify=post && verdict.decision==="allow" ? [replyNotification(db,id,date)] : [];
    const statements=verdict.decision==="review"
      ? [db.prepare("UPDATE limits SET count=count WHERE owner=?").bind(actor.id),insert]
      : [insert,...notify];
    if (activity) statements.push(db.prepare(`INSERT INTO activities(post,starts_at,capacity)
      SELECT id,?,? FROM posts WHERE id=?`).bind(activity.startsAt,activity.capacity,id));
    const result=(await db.batch([...statements,previous])).at(-1);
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
    const event=crypto.randomUUID();
    await db.batch([
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date)
        SELECT ?,id,?,?,?,? FROM posts WHERE ${predicate}`)
        .bind(event,actor.id,data.locked ? "replies_locked" : "replies_unlocked",
          data.locked ? "关闭回复" : "重新开放回复",new Date().toISOString(),...keys),
      update,
      // #303 版务关闭回复时通知帖子作者；重新开放不发通知。
      ...(data.locked ? [moderationNotification(db,event,"locked","posts",post.id)] : []),
    ]);
  } else {
    await update.run();
  }
  const current=await db.prepare("SELECT locked FROM posts WHERE id=? AND decision='allow'").bind(post.id).first();
  if (!current) throw new Problem(404,"帖子暂时不可查看。");
  return {locked:current.locked ?? null};
}

async function postAction(db, actor, id, action, data, store = null) {
  if (["withdraw","hide","restore"].includes(action)) {
    if (action==="hide" && !actor.reviewer) {
      // #226 圈主和版主下架本圈内容；跨圈或不属于圈子的帖子一律拒绝。
      const target=await getPost(db,id,actor);
      if (!await moderationScope(db,actor,target)) throw new Problem(403,"只能处置本圈内容。");
      return json(await handleContent(db,actor,id,action,data,store,{circle:target.circle}));
    }
    return json(await handleContent(db,actor,id,action,data,store));
  }
  if (action === "edit") return json(await editPost(db,actor,id,data));
  if (action === "feature") {
    // #306 板块精选帖：审核员或宗主可设置；圈主/版主只能在本圈内设置。
    const target=await getPost(db,id,actor);
    const on = data.featured !== false;
    const state = await db.prepare("SELECT decision FROM posts WHERE id=?").bind(target.id).first();
    if (on && state?.decision !== "allow") throw new Problem(409,"只能精选已经公开的帖子。");
    if (!(actor.reviewer || actor.pilotMentor) && !await moderationScope(db,actor,target)) {
      throw new Problem(403,"只有审核员、宗主或本圈版主可以设置精选。");
    }
    if (on) {
      const board = target.circle ? "circle" : "type";
      const key = target.circle || target.type;
      const used = await db.prepare(`SELECT COUNT(*) AS n FROM posts
        WHERE featured=1 AND decision='allow' AND ${board}=? AND id<>?`).bind(key,target.id).first();
      if (Number(used.n) >= 3) throw new Problem(409,"每个板块最多 3 篇精选帖，请先取消一篇再设置。");
    }
    const now = new Date().toISOString();
    await db.batch([
      db.prepare("UPDATE posts SET featured=?,featured_at=? WHERE id=?").bind(on?1:0,on?now:null,target.id),
      db.prepare(`INSERT INTO moderation_events(id,target,actor,action,reason,date) VALUES (?,?,?,?,?,?)`)
        .bind("ft-"+crypto.randomUUID(),target.id,actor.id,on?"featured":"unfeatured","",now),
    ]);
    return json({featured:on});
  }
  const post=await getPost(db,id,actor);
  // 举报同样要先确认帖子对本人可见，否则私密圈内容会以 200 回应非成员。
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
  // #303 采纳和通知同一事务；重复采纳同一回答时通知按回答编号去重。
  const [result]=await db.batch([
    db.prepare(`UPDATE posts SET accepted=? WHERE id=? AND decision='allow' AND EXISTS
      (SELECT 1 FROM replies WHERE id=? AND post=? AND parent IS NULL AND decision='allow' AND owner IS DISTINCT FROM ?)
      RETURNING id`).bind(answer,post.id,answer,post.id,actor.id),
    acceptedNotification(db,post.id,answer),
  ]);
  if (!result.results.length) throw new Problem(400,"请选择其他同学在本帖中的公开回答。");
  return json({accepted:answer});
}

export async function api(request,env,previewUser) {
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
    const actor=await identity(env,session?.user,previewUser);
    const groups=identityGroups(env);
    if (readingSnapshot) {
      const access = actor && await membership(db,actor);
      if (access && !usesNavigation) await ready(db,examples);
      const authMode = usesNavigation ? "supabase" : examples ? "preview" : "sites";
      const compact = new URL(request.url).searchParams.get("compact") === "1";
      const data=await snapshot(db,actor,access,authMode,undefined,{compact});
      // 快照只带会话信息时（compact=1），帖子改由 /posts?view= 服务端查询。
      if (access) data.feedQueryAvailable=true;
      // #304 资格状态：给界面显示到期日与续期提示；已到期/停用也返回，便于给出明确原因。
      if (actor && !session?.user?.is_anonymous) {
        data.membership=await membershipStatus(db,actor);
        data.membership.renewal=await renewalStatus(db,actor.id);
      }
      if (access) data.unreadNotifications=await unreadNotifications(db,actor);
      data.canManageTopics=Boolean(access && actor.pilotMentor);
      // #306 精选：审核员与宗主可设置板块精选帖（圈主/版主在接口侧按圈子范围放行）。
      data.canFeature=Boolean(actor && (actor.reviewer || actor.pilotMentor));
      if (actor && !session?.user?.is_anonymous && groups.length) data.identityGroups=groups;
      if (actor && accountNumbersEnabled(env) && !session?.user?.is_anonymous) {
        try { Object.assign(data.user,await ownAccountNumbers(db,env,actor,session?.user)); }
        catch { data.user.accountNumbersUnavailable=true; }
      }
      if (usesNavigation) data.navigationOtpUrl=navigationOtpUrl(env);
      return withNavigationCookies(json(await addPublicWorkLinks(env,data)),session?.cookies ?? []);
    }
    if (request.method==="GET" && path===root+"/notifications") {
      if (!groups.length) throw new Problem(404,"站内通知暂未开放。");
      if (!actor || session?.user?.is_anonymous) throw new Problem(401,"请先登录依门账号。");
      return json(await identityNotifications(db,actor));
    }
    // 可选提醒邮件开关：只读当前账号的设置（写操作在下面的 POST 分支）。
    // 收件人既可能是普通成员，也可能是审核员，所以不强制先入会。
    if (request.method==="GET" && path===root+"/profile/mail") {
      if (!usesNavigation || !identityMailEnabled(env)) throw new Problem(404,"邮件设置暂未开放。");
      if (!actor || session?.user?.is_anonymous) throw new Problem(401,"请先登录依门账号。");
      if (!actor.reviewer) await requireMember(db,actor);
      return json(await viewMailPreference(db,actor));
    }
    const identityPath=root+"/identity";
    if (path===identityPath || path.startsWith(identityPath+"/")) {
      if (!groups.length) throw new Problem(404,"身份核验暂未开放。");
      if (!actor || session?.user?.is_anonymous) throw new Problem(401,"请先登录依门账号。");
      const route=path.slice(identityPath.length);
      const mail=/^\/applications\/([a-f0-9-]{36})\/mail$/.exec(route);
      if (mail) {
        if (!usesNavigation || !identityMailEnabled(env)) throw new Problem(404,"事务邮件暂未开放。");
        if (request.method==="GET") return json(await viewIdentityMail(db,actor,mail[1]));
        if (request.method==="POST") {
          const fields=await payload(request);
          await allowance(db,actor.id);
          // 「发送结果不明」没有自动重试出口，管理员核对服务商结果后用 requeue-unknown 重新入队。
          return json(await (fields.action==="requeue-unknown"
            ? requeueIdentityMail(db,actor,mail[1],fields)
            : retryIdentityMail(db,actor,mail[1],fields)));
        }
        throw new Problem(404,"邮件操作不存在。");
      }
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
    const activity=/^\/api\/community\/activities(?:\/([\w-]+)(?:\/(registration))?)?$/.exec(path);
    if (activity) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      const verified=activityPhoneVerified(env,actor,session?.user);
      if (request.method==="GET" && !activity[2]) {
        return json(activity[1] ? await readActivity(db,actor,activity[1],verified)
          : await activitiesPage(db,actor,verified,new URL(request.url).searchParams.get("cursor")));
      }
      if (request.method==="POST" && activity[2]) {
        const data=await payload(request);
        await allowance(db,actor.id);
        return json(await changeActivityRegistration(db,actor,activity[1],data,verified));
      }
      throw new Problem(404,"活动接口不存在。");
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
      const renewals = await renewalQueue(db);
      return json({...queue,renewals:renewals.items,mentorAccess:await mentorPilotStatus(db,env),accountNumbersEnabled:accountNumbersEnabled(env),
        identityMailEnabled:usesNavigation && identityMailEnabled(env)});
    }
    // #303 社区站内通知。和身份审核通知（#268）的 /notifications 分开，合并后可在同一个面板里显示。
    if (request.method==="GET" && path===root+"/inbox") {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      return json(await listNotifications(db,actor,new URL(request.url).searchParams));
    }
    // #228 分页：GET /posts 按最近活跃取更早的一页，GET /posts/<编号> 取单帖。
    if (request.method==="GET" && [root+"/feed/highlights",root+"/feed/replies"].includes(path)) {
      if (!actor) throw new Problem(401,"请先登录社区。");
      await requireMember(db,actor);
      if (!usesNavigation) await ready(db,examples);
      return json(path.endsWith("/highlights") ? await feedHighlights(db,actor)
        : await incomingReplies(db,actor,new URL(request.url).searchParams));
    }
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
      if (params.has("view")) return json(await readFeed(db,actor,params));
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
    const renewal=/^\/api\/community\/review\/membership\/([a-f0-9]{64})$/.exec(path);
    const review=/^\/api\/community\/review\/([pr]-[\w-]+)$/.exec(path);
    const report=/^\/api\/community\/reports\/([\w-]+)\/dismiss$/.exec(path);
    const match=/^\/api\/community\/posts\/([\w-]+)\/(replies|save|accept|lock|edit|withdraw|hide|restore|report|feature)$/.exec(path);
    const circleAction=/^\/api\/community\/circles\/([\w-]+)\/(join|leave|manage)$/.exec(path);
    const helpful=/^\/api\/community\/posts\/([\w-]+)\/replies\/([\w-]+)\/helpful$/.exec(path);
    if (helpful) {
      // #305 「有用」只给有效成员；依门匿名（游客）会话即使拿到加入资格也不能投。
      if (session?.user?.is_anonymous) throw new Problem(403,"请登录依门账号后再标记有用。");
      const data=await payload(request);
      await allowance(db,actor.id);
      await requireMember(db,actor);
      if (!usesNavigation) await ready(db,examples);
      return json(await markHelpful(db,actor,helpful[1],helpful[2],data));
    }
    if (!review && !renewal && !report && !match && !helpful && !circleAction && !["posts","verify","invite","circles","profile","profile/mail","inbox/read","membership/renew"].some(route=>path===root+"/"+route)) {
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
    if (path===root+"/membership/renew") {
      if (!actor || session?.user?.is_anonymous) throw new Problem(401,"请先登录依门账号。");
      return json(await requestRenewal(db,actor,data));
    }
    if (path===root+"/verify") return json(await confirmCode(db,actor,data));
    if (path===root+"/invite") return json(await issueCode(db,actor,data,env));
    if (renewal) {
      if (!actor?.reviewer) throw new Problem(403,"只有审核员可以处理续期申请。");
      return json(await decideRenewal(db,actor,renewal[1],data));
    }
    if (review) return json(await reviewItem(db,actor,review[1],data));
    if (report) return json(await dismissReport(db,actor,report[1]));
    // 下架和审核员关闭回复属于版务操作，审核员不必先加入试点。
    // #306 精选由审核员/宗主/本圈版主判定，不需要先成为有效成员。
    const moderating = ["hide","restore","feature"].includes(match?.[2]) || (match?.[2] === "lock" && actor.reviewer);
    if (!withFile && !moderating && path!==root+"/profile/mail" && path!==root+"/membership/renew") await requireMember(db,actor);
    if (path===root+"/profile/mail") {
      if (!usesNavigation || !identityMailEnabled(env)) throw new Problem(404,"邮件设置暂未开放。");
      if (!actor.reviewer) await requireMember(db,actor);
      return json(await setMailPreference(db,actor,data));
    }
    if (path===root+"/profile") return json(await editProfile(db,actor,data));
    if (path===root+"/inbox/read") return json(await readNotifications(db,actor,data));
    if (path===root+"/circles") return json(await createCircle(db,actor,data),201);
    if (circleAction?.[2]==="join") return json(await joinCircle(db,actor,circleAction[1]));
    if (circleAction?.[2]==="leave") return json(await leaveCircle(db,actor,circleAction[1]));
    if (circleAction) return json(await manageCircle(db,actor,circleAction[1],data));
    if (publishing) {
      const post=match ? await getPost(db,match[1],actor) : null;
      const verified=data.type==="activity" && activityPhoneVerified(env,actor,session?.user);
      return json(await write(db,actor,data,post,file,env,verified),201);
    }
    return await postAction(db,actor,match[1],match[2],data,env.ATTACHMENTS);
  } catch (error) {
    if (error instanceof Problem) return json({error:error.message},error.status);
    console.error("Community storage request failed", error.name);
    return json({error:"社区暂时未连接，请稍后重试。"},503);
  }
}
