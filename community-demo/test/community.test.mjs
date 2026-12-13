import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { createObjectStore } from "../dev/object-store.mjs";
import { api } from "../server/api.js";
import { activityLock, registrationMutation } from "../server/activities.js";
import { identity } from "../server/membership.js";
import { moderate, moderatePublication } from "../server/moderate.js";
import { snapshot } from "../server/storage.js";
import { attachmentLimit } from "../shared/content.js";
import { homeHighlights, orderPosts, replyCount } from "../ui/feedSort.js";

const root="/api/community";
const endpoint=root+"/posts";
const reviewerEnv=()=>({DB:database(),COMMUNITY_REVIEWERS:"operator@example.test"});
// 预览身份必须是显式构造并带 preview:true 标记的对象，测试里的模拟账号统一从这里生成。
const fixtureUser=name=>name ? {id:name,email:name+"@example.test",preview:true} : undefined;

function client(env,name) {
  return async (path=root,body,overrides={})=>{
    const headers=new Headers({Origin:"https://community.test"});
    if (body !== undefined) headers.set("Content-Type","application/json");
    for (const [key,value] of Object.entries(overrides)) headers.set(key,value);
    const r=await api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,
      body:body === undefined ? undefined : JSON.stringify(body)}),env,fixtureUser(name));
    return {status:r.status,data:await r.json(),headers:r.headers};
  };
}

async function enroll(reviewer, member) {
  const {user}=(await member()).data;
  const issued=await reviewer(root+"/invite",{account:user.id});
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  const verified=await member(root+"/verify",{code:issued.data.code});
  assert.deepEqual(verified.data,{verified:true});
}

async function legacyPendingReply(db, id) {
  await db.prepare("UPDATE replies SET decision='review',published=NULL WHERE id=?").bind(id).run();
}

test("无身份保持访客，真实环境只映射有效会话及服务端角色",async ()=>{
  const id="00000000-0000-4000-8000-000000000001";
  const env={COMMUNITY_AUTH:"supabase",COMMUNITY_REVIEWERS_IDS:id,COMMUNITY_DEVELOPERS_IDS:id};
  const preview=fixtureUser("operator");
  assert.equal(await identity(env,undefined,preview),null);
  assert.equal(await identity(env,{id,is_anonymous:true},preview),null);
  assert.equal(await identity(env,{id:"invalid"},preview),null);
  const actor=await identity(env,{id,email:"synthetic@example.test"},preview);
  assert.equal(actor.role,"dev");
  assert.equal(actor.reviewer,true);
  assert.equal((await identity(reviewerEnv(),undefined,preview)).reviewer,true);
  const guest=client(reviewerEnv());
  assert.equal((await guest()).data.user,null);
  assert.equal((await guest(root+"/review")).status,403);
});

test("伪造平台身份请求头仍按访客处理，受保护操作被拒绝",async ()=>{
  // 默认入口不带 previewUser（等同正式入口的 fetch），因此不看任何平台注入头。
  const env=reviewerEnv();
  const forged={Origin:"https://community.test","oai-authenticated-user-id":"operator",
    "oai-authenticated-user-email":"operator@example.test","oai-authenticated-user-is-anonymous":"false"};
  async function call(path=root,{method="GET",body,headers={}}={}) {
    const fields=new Headers({...forged,...headers});
    if (body!==undefined) fields.set("Content-Type","application/json");
    const r=await api(new Request("https://community.test"+path,{method,headers:fields,
      body:body===undefined ? undefined : JSON.stringify(body)}),env);
    return {status:r.status,data:await r.json().catch(()=>null)};
  }
  assert.equal((await call()).data.user,null);
  assert.equal((await call(endpoint,{method:"POST",body:{type:"question",title:"伪造身份发帖",body:"这条不应写入。",token:"forged"}})).status,401);
  assert.equal((await call(root+"/invite",{method:"POST",body:{account:"0000001"}})).status,401);
  assert.equal((await call(root+"/review")).status,403);
  // identity() 同样只认显式标记：请求派生对象当第三个参数传进来不会变成审核员。
  const derived={id:"operator",email:"operator@example.test"};
  assert.equal(await identity(env,undefined,derived),null);
  assert.equal((await identity(env,undefined,{...derived,preview:false})),null);
  assert.equal((await identity(env,undefined,{...derived,preview:true})).reviewer,true);
});

test("服务端按成员范围筛选、排序和分页，搜索保持原有中文与回复定位语义",async ()=>{
  const env=reviewerEnv();
  const reviewer=client(env,"operator"), a=client(env,"feed_a"), b=client(env,"feed_b"), guest=client(env);
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const page=(client,params)=>client(endpoint+"?"+new URLSearchParams({view:"all",...params}));
  assert.equal((await page(guest,{})).status,401);
  assert.equal((await page(a,{view:"bad"})).status,400);
  assert.equal((await page(a,{sort:"hot",cursor:'[0,"wrong","","",""]'})).status,400);
  const circle=(await a(root+"/circles",{name:"研讨练习"})).data.id;
  const first=(await a(endpoint,{type:"question",title:"申请经验",body:"ＡＩ 课程和推荐免试",token:"feed-q",circle})).data.id;
  const second=(await b(endpoint,{type:"experience",title:"字面百分号 %",body:"处理引用资料。",token:"feed-exp"})).data.id;
  const third=(await a(endpoint,{type:"question",title:"暂无回答",body:"开学后怎么熟悉课程？",token:"feed-empty"})).data.id;
  const hidden=(await b(endpoint,{type:"discussion",title:"仅占位的帖子",body:"草稿测试数据。",token:"feed-removed"})).data.id;
  assert.equal((await b(endpoint+"/"+hidden+"/withdraw",{})).status,200);
  assert.equal((await a(endpoint+"/"+second+"/save",{saved:true})).status,200);
  const firstReply=(await b(endpoint+"/"+first+"/replies",{body:"参考读书清单。",token:"feed-r1"})).data.id;
  await b(endpoint+"/"+first+"/replies",{body:"还要检查出处。",token:"feed-r2"});
  await a(endpoint+"/"+first+"/replies",{body:"谢谢分享。",parent:firstReply,token:"feed-r3"});
  const risk=(await b(endpoint+"/"+third+"/replies",{body:"网传考试取消。",token:"feed-held"})).data;
  assert.equal(risk.decision,"review");
  const ids=result=>result.data.posts.map(post=>post.id);
  assert.deepEqual(ids(await page(a,{q:"ai 保研 读书清单"})),[first]);
  assert.equal((await page(a,{q:"读书清单"})).data.matches[first],firstReply);
  assert.deepEqual(ids(await page(a,{q:"％"})),[second]);
  assert.deepEqual(ids(await page(a,{q:"占位"})),[]);
  assert.deepEqual(ids(await page(a,{q:"考试取消"})),[]);
  assert.deepEqual(ids(await page(a,{view:"question-unanswered"})),[third]);
  assert.deepEqual(ids(await page(a,{view:"question",circle})),[first]);
  assert.deepEqual(ids(await page(a,{view:"saved"})),[second]);
  assert.deepEqual(ids(await page(b,{view:"saved"})),[]);
  const ordinary=(await a()).data;
  const compact=(await a(root+"?compact=1")).data;
  assert.equal(compact.feedQueryAvailable,true);
  assert.deepEqual(compact.posts,[]);
  assert.deepEqual(compact.saved,ordinary.saved);
  assert.deepEqual(compact.notices,ordinary.notices);
  for (const sort of ["active","newest","replies","hot"]) {
    const all=await page(a,{sort});
    const limited=await page(a,{sort,limit:1});
    const more=await page(a,{sort,limit:5,cursor:limited.data.cursor});
    assert.deepEqual([...ids(limited),...ids(more)],ids(all));
    for (const id of [first,second,third]) assert.ok(ids(all).includes(id));
    assert.ok(!ids(all).includes(hidden));
  }
  const incoming=(await a(root+"/feed/replies?limit=1")).data;
  const next=(await a(root+"/feed/replies?cursor="+encodeURIComponent(incoming.cursor))).data;
  assert.equal(incoming.items.length,1);
  assert.equal(next.items.length,1);
  assert.ok([...incoming.items,...next.items].every(item=>item.post===first && item.id!==risk.id));
  assert.equal((await guest(root+"/feed/highlights")).status,401);
});

test("搜索扫描上限后可以从空页继续定位更早的帖子",async ()=>{
  const env=reviewerEnv();
  const a=client(env,"feed-reader"), reviewer=client(env,"operator");
  await enroll(reviewer,a);
  await env.DB.prepare(`WITH RECURSIVE numbers(i) AS (
    SELECT 1 UNION ALL SELECT i+1 FROM numbers WHERE i<301
  ) INSERT INTO posts(id,type,author,author_name,date,title,body)
    SELECT 'older-' || i,'experience','member','测试成员','2026-11-29T12:00:00.000Z',
    CASE WHEN i=1 THEN '唯一目标' ELSE '检索边界样本' END,'公开资料' FROM numbers`).run();
  const found=await a(endpoint+"?view=all&sort=newest&q="+encodeURIComponent("唯一目标"));
  assert.equal(found.status,200);
  assert.deepEqual(found.data.posts,[]);
  assert.ok(found.data.cursor);
  const next=await a(endpoint+"?view=all&sort=newest&q="+encodeURIComponent("唯一目标")+"&cursor="+encodeURIComponent(found.data.cursor));
  assert.deepEqual(next.data.posts.map(post=>post.id),["older-1"]);
  assert.equal(next.data.cursor,null);
});

test("社区编号可稳定分配，停用功能后仍能继续兑换既有邀请",async ()=>{
  const env={...reviewerEnv(),COMMUNITY_ACCOUNT_NUMBERS_ENABLED:"1"};
  const reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  assert.equal((await client(env)()).data.user,null);
  const [first,repeated]=await Promise.all([a(),a()]);
  assert.equal(first.data.user.uid,"0000001");
  assert.deepEqual(first.data.user,repeated.data.user);
  assert.equal((await b()).data.user.uid,"0000002");
  const {uid,joinCode,id}=first.data.user;
  assert.match(joinCode,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await env.DB.prepare("UPDATE account_numbers SET join_code=? WHERE owner=?").bind("K7MP2W4NX8R6",(await b()).data.user.id).run();
  const path=root+"/invite";
  assert.equal((await b(path,{account:uid,action:"status"})).status,403);
  assert.equal((await reviewer(path,{account:"9999999",action:"status"})).status,404);
  assert.equal((await reviewer(path,{account:"k7mp 2w4n x8r6",action:"status"})).data.status,"available");
  const issued=await reviewer(path,{account:joinCode.toLowerCase()});
  assert.equal(issued.status,200);
  assert.equal((await reviewer(path,{account:uid,action:"status"})).data.status,"pending");
  assert.equal((await reviewer(path,{account:id,action:"status"})).data.status,"pending");
  env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED="0";
  assert.equal((await a()).data.user.uid,undefined);
  assert.equal((await reviewer(path,{account:uid})).status,400);
  assert.equal((await b(root+"/verify",{code:issued.data.code})).status,422);
  assert.equal((await a(root+"/verify",{code:issued.data.code})).status,200);
  assert.equal((await a(root+"/verify",{code:issued.data.code})).status,422);
  env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED="1";
  assert.equal((await a()).data.user.uid,uid);
  assert.equal((await a()).data.user.joinCode,joinCode);
  assert.equal((await reviewer(path,{account:uid,action:"status"})).data.status,"member");
});

test("活动并发报名不超卖，取消释放名额，手机核验和开始时间各自生效",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1"};
  const reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b"), c=client(env,"c");
  for (const member of [a,b,c]) await enroll(reviewer,member);
  env.COMMUNITY_PREVIEW_PHONE_OWNERS=(await a()).data.user.id+","+(await b()).data.user.id;
  const list=root+"/activities";
  const fields={type:"activity",title:"研学交流活动",body:"分享公开学习资料。",token:"activity-one",capacity:1,
    startsAt:new Date(Date.now()+3600_000).toISOString()};
  assert.equal((await client(env)(list)).status,401);
  assert.equal((await reviewer(list)).status,403);
  assert.equal((await c(endpoint,fields)).status,403);
  assert.equal((await a(endpoint,{...fields,capacity:0})).status,400);
  assert.equal((await a(endpoint,{...fields,circle:"ai"})).status,400);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.equal((await a(endpoint,fields)).data.id,created.data.id);
  const id=created.data.id, route=list+"/"+id, signup=route+"/registration";
  assert.equal((await c(signup,{registered:true})).status,403);
  const [one,two]=await Promise.all([a(signup,{registered:true}),b(signup,{registered:true})]);
  assert.deepEqual([one.status,two.status].sort(),[200,409]);
  const winner=one.status===200 ? a : b, next=winner===a ? b : a;
  assert.equal((await winner(signup,{registered:true})).data.registered,1);
  assert.equal((await winner(route)).data.myRegistration,true);
  assert.equal((await next(route)).data.myRegistration,false);
  assert.equal((await winner(signup,{registered:false})).data.registered,0);
  assert.equal((await next(signup,{registered:true})).data.registered,1);
  await env.DB.prepare("UPDATE activities SET starts_at=? WHERE post=?").bind("2000-01-01T00:00:00.000Z",id).run();
  assert.equal((await next(route)).data.started,true);
  assert.match((await winner(signup,{registered:true})).data.error,/活动已开始/);
  assert.equal((await c(list)).data.items[0].phoneVerified,false);
  assert.equal((await a(endpoint+"/"+id+"/withdraw",{})).status,200);
  assert.equal((await b(route)).status,404);
});

test("活动名额的计数与写入在 db.batch 里串行判定，同一批次的两条报名只成交一条",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1"};
  const reviewer=client(env,"operator"), a=client(env,"race_a"), b=client(env,"race_b");
  for (const member of [a,b]) await enroll(reviewer,member);
  env.COMMUNITY_PREVIEW_PHONE_OWNERS=(await a()).data.user.id;
  const created=await a(endpoint,{type:"activity",title:"名额串行验证",body:"验证同一个事务里的名额判定。",token:"race-one",
    capacity:1,startsAt:new Date(Date.now()+3600_000).toISOString()});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.id, at=new Date().toISOString();
  const first={id:(await a()).data.user.id,pilotMentor:false};
  const second={id:(await b()).data.user.id,pilotMentor:false};
  // 本机 sqlite 是同步的，db.batch 就是一个事务、语句按顺序执行；生产里 D1 的 batch 同样串行，
  // Postgres 侧再由 activityLock 的 UPDATE 行锁把跨请求的两个批次排成先后。这里把两次报名放进
  // 同一批次，验证「计数 → 写入」的条件本身足以挡住超卖，不需要另造假异步。
  await env.DB.batch([
    activityLock(env.DB,id),registrationMutation(env.DB,first,id,true,at),
    activityLock(env.DB,id),registrationMutation(env.DB,second,id,true,at),
  ]);
  const [{results}]=await env.DB.batch([
    env.DB.prepare("SELECT owner FROM activity_registrations WHERE activity=?").bind(id),
  ]);
  assert.deepEqual(results.map(row=>row.owner),[first.id]);
});

test("活动列表按开始时间游标翻页，非公开活动不进列表",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1"};
  const reviewer=client(env,"operator"), a=client(env,"page_a");
  await enroll(reviewer,a);
  const owner=(await a()).data.user.id, base=Date.now()+3600_000;
  const startsAt=index=>new Date(base+index*60_000).toISOString();
  const statements=[];
  const add=(id,index,{circle=null,decision="allow"}={})=>{
    statements.push(env.DB.prepare(`INSERT INTO posts(id,type,title,owner,author,author_name,date,body,circle,decision)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id,"activity","分页活动"+index,owner,"同学·page","同学·page",
      startsAt(index),"分页样本。",circle,decision));
    statements.push(env.DB.prepare("INSERT INTO activities(post,starts_at,capacity) VALUES(?,?,2)")
      .bind(id,startsAt(index)));
  };
  for (let index=0;index<21;index++) add("p-page-"+String(index).padStart(2,"0"),index);
  add("p-page-withdrawn",5,{decision:"withdrawn"});
  add("p-page-circle",6,{circle:"ai"});
  await env.DB.batch(statements);
  const expected=Array.from({length:21},(_,index)=>startsAt(20-index));
  const first=await a(root+"/activities");
  assert.equal(first.status,200);
  assert.equal(first.data.items.length,20);
  assert.deepEqual(first.data.items.map(row=>row.startsAt),expected.slice(0,20));
  assert.ok(!first.data.items.some(row=>["p-page-withdrawn","p-page-circle"].includes(row.id)));
  assert.ok(first.data.cursor);
  const second=await a(root+"/activities?cursor="+encodeURIComponent(first.data.cursor));
  assert.deepEqual(second.data.items.map(row=>row.startsAt),[expected[20]]);
  assert.equal(second.data.cursor,null);
  assert.equal((await a(root+"/activities?cursor="+encodeURIComponent('"bad"'))).status,400);
});

test("停用成员不再占用活动名额，失败提示按活动状态区分",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1"};
  const reviewer=client(env,"operator"), a=client(env,"seat_a"), b=client(env,"seat_b"), c=client(env,"seat_c");
  for (const member of [a,b,c]) await enroll(reviewer,member);
  const owner=(await a()).data.user.id, bId=(await b()).data.user.id, cId=(await c()).data.user.id;
  env.COMMUNITY_PREVIEW_PHONE_OWNERS=[owner,bId,cId].join(",");
  const list=root+"/activities", future=()=>new Date(Date.now()+3600_000).toISOString();
  const created=await a(endpoint,{type:"activity",title:"实验室开放日",body:"参观实验室并听公开讲座。",token:"seat-one",
    capacity:1,startsAt:future()});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.id, route=list+"/"+id, signup=route+"/registration";
  assert.equal((await b(signup,{registered:true})).status,200);
  const full=await c(signup,{registered:true});
  assert.equal(full.status,409);
  assert.match(full.data.error,/名额已满/);
  // 停用占位成员：报名行保留，但不再计入名额，其他成员可以报名。
  assert.equal((await reviewer(root+"/invite",{action:"suspend",account:bId})).status,200);
  assert.equal((await a(route)).data.registered,0);
  const seated=await c(signup,{registered:true});
  assert.equal(seated.status,200,JSON.stringify(seated.data));
  assert.equal(seated.data.registered,1);
  const kept=await env.DB.prepare("SELECT COUNT(*) AS total FROM activity_registrations WHERE activity=?")
    .bind(id).first();
  assert.equal(Number(kept.total),2);
  // 已开始与已撤回给出各自的提示，不再一律报「名额已满」。
  await env.DB.prepare("UPDATE activities SET starts_at=? WHERE post=?")
    .bind("2000-01-01T00:00:00.000Z",id).run();
  const started=await a(signup,{registered:true});
  assert.equal(started.status,409);
  assert.match(started.data.error,/活动已开始/);
  const cancelStarted=await c(signup,{registered:false});
  assert.equal(cancelStarted.status,409);
  assert.match(cancelStarted.data.error,/活动已开始/);
  const second=await a(endpoint,{type:"activity",title:"线上答疑",body:"交流公开文献和组会经验。",token:"seat-two",
    capacity:2,startsAt:future()});
  assert.equal(second.status,201,JSON.stringify(second.data));
  assert.equal((await a(endpoint+"/"+second.data.id+"/withdraw",{})).status,200);
  const withdrawn=await c(list+"/"+second.data.id+"/registration",{registered:true});
  assert.equal(withdrawn.status,409);
  assert.match(withdrawn.data.error,/已撤回/);
});
test("审核员可批量查询和处理邀请，失败项目不会覆盖已有邀请",async ()=>{
  const env={...reviewerEnv(),COMMUNITY_ACCOUNT_NUMBERS_ENABLED:"1"};
  const reviewer=client(env,"operator"), a=client(env,"batch_a"), b=client(env,"batch_b");
  const [aUser,bUser]=await Promise.all([a(),b()]).then(responses=>responses.map(response=>response.data.user));
  const batch=root+"/invite/batch";
  const accounts=[aUser.uid,aUser.joinCode,bUser.uid,"9999999"];
  assert.equal((await a(batch,{action:"status",accounts})).status,403);
  assert.equal((await reviewer(batch,{action:"issue",accounts:Array(11).fill(aUser.uid)})).status,400);
  assert.equal((await reviewer(batch,{action:"suspend",accounts})).status,400);
  const {results:lookup}=(await reviewer(batch,{action:"status",accounts})).data;
  assert.deepEqual(lookup.map(row=>row.status),["available",409,"available",404]);
  const {results:issued}=(await reviewer(batch,{action:"issue",accounts})).data;
  assert.deepEqual(issued.map(row=>row.ok),[true,false,true,false]);
  assert.notEqual(issued[0].code,issued[2].code);
  const issueAgain=await reviewer(batch,{action:"issue",accounts:[bUser.uid]});
  assert.equal(issueAgain.data.results[0].status,409);
  const revoke=await reviewer(batch,{action:"revoke",accounts:[aUser.uid,"9999999"]});
  assert.deepEqual(revoke.data.results.map(row=>row.ok),[true,false]);
  assert.equal((await a(root+"/verify",{code:issued[0].code})).status,422);
  assert.equal((await a(root+"/verify",{code:issued[2].code})).status,422);
  assert.equal((await b(root+"/verify",{code:issued[2].code})).status,200);
  const {results:updated}=(await reviewer(batch,{action:"status",accounts:[aUser.uid,bUser.uid]})).data;
  assert.deepEqual(updated.map(row=>row.status),["inactive","member"]);
  assert.deepEqual(updated[0].history.map(event=>event.action).sort(),["invite_issued","invite_revoked"]);
  assert.deepEqual(updated[1].history.map(event=>event.action),["invite_issued"]);
  assert.ok(!JSON.stringify(updated).includes(issued[2].code));
});

test("受邀成员直接发帖互回，支持重试、采纳、收藏和旧审核隔离",async ()=>{
  const env=reviewerEnv();
  const guest=client(env), a=client(env,"student_a"), b=client(env,"student_b"), reviewer=client(env,"operator");
  const fields={type:"question",title:"课程作业安排",body:"大家更习惯哪一种作业？",token:"test-post"};
  const sample=await guest();
  assert.equal(sample.data.authMode,"sites");assert.equal(sample.data.user,null);
  for (const field of ["posts","circles","resources","saved","notices"]) {
    assert.deepEqual(sample.data[field],[]);
    assert.deepEqual((await a()).data[field],[]);
  }
  assert.equal((await guest(endpoint,fields)).status,401);
  assert.equal((await a(endpoint,fields)).status,403);
  assert.equal((await a("/api/community/role",{role:"dev"})).status,404);
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  assert.deepEqual((await b()).data.posts,[]);
  assert.equal((await a(endpoint,{...fields,type:"letter"})).status,403);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.equal(created.data.decision,"allow");
  assert.equal((await a(endpoint,fields)).data.id,created.data.id);
  const post=endpoint+"/"+created.data.id;
  assert.ok((await b()).data.posts.some(p=>p.id===created.data.id));
  const answer=await b(post+"/replies",{body:"我喜欢每周反馈。",token:"answer"});
  assert.equal(answer.data.decision,"allow");
  const reply=await a(post+"/replies",{body:"谢谢，多久答疑一次？",token:"follow",parent:answer.data.id});
  assert.equal(reply.status,201,JSON.stringify(reply.data));
  assert.equal((await b(post+"/accept",{replyId:answer.data.id})).status,403);
  assert.equal((await a(post+"/accept",{replyId:answer.data.id})).status,200);
  assert.equal((await b(post+"/save",{saved:true})).status,200);
  assert.ok((await b()).data.saved.includes(created.data.id));assert.deepEqual((await a()).data.saved,[]);
  const visible=(await b()).data.posts.find(p=>p.id===created.data.id);
  assert.equal(visible.replies.find(item=>item.id===reply.data.id).parent,answer.data.id);
  assert.equal(visible.accepted,answer.data.id);
  // #228：只有提问者能取消采纳；取消后快照里 accepted 回到 null，可以重复取消、再次采纳。
  assert.equal((await b(post+"/accept",{replyId:""})).status,403);
  assert.equal((await b()).data.posts.find(p=>p.id===created.data.id).accepted,answer.data.id);
  const undone=await a(post+"/accept",{replyId:""});
  assert.equal(undone.status,200);assert.deepEqual(undone.data,{accepted:null});
  assert.equal((await b()).data.posts.find(p=>p.id===created.data.id).accepted,null);
  assert.equal((await a(post+"/accept",{replyId:""})).status,200);
  assert.equal((await a(post+"/accept",{replyId:answer.data.id})).status,200);
  assert.equal((await b()).data.posts.find(p=>p.id===created.data.id).accepted,answer.data.id);
  assert.equal(visible.owner,null);assert.ok(!JSON.stringify(visible).includes("example.test"));
  assert.equal(visible.example,false);
  assert.equal((await a(post+"/replies",{body:"交钱锁定保研名额，先付定金。",token:"sale"})).status,422);
  assert.equal((await a(post+"/replies",{body:"林老师收钱给分。",token:"allegation"})).status,422);
  assert.deepEqual((await reviewer(root+"/review")).data.pending,[]);
  const queued=await a(post+"/replies",{body:"旧版本提交的待审回复。",token:"review"});
  await legacyPendingReply(env.DB,queued.data.id);
  assert.equal((await a()).data.notices[0].id,queued.data.id);
  assert.ok(!(await b()).data.notices.some(item=>item.id===queued.data.id));
  assert.ok(!JSON.stringify((await b()).data).includes("旧版本提交的待审回复"));
  assert.equal((await b("/api/community/review")).status,403);
  assert.equal((await reviewer("/api/community/review")).data.pending[0].id,queued.data.id);
  const reason="请用脱敏方式描述并补充来源。";
  assert.equal((await reviewer(root+"/review/"+queued.data.id,{verdict:"revise",reason})).status,200);
  const returned=(await a()).data.notices.find(item=>item.id===queued.data.id);
  assert.equal(returned.decision,"revise");assert.equal(returned.reason,reason);
  assert.equal(returned.post,created.data.id);
  const corrected=await a(post+"/replies",{body:"我在哪里反馈评分疑问？",token:"corrected"});
  assert.equal(corrected.data.decision,"allow");
  assert.ok(JSON.stringify((await b()).data).includes("反馈评分疑问"));
  assert.deepEqual((await guest()).data.posts,[]);
});

test("作者和审核员可以关闭回复，审核员关闭的作者不能重开",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b"), c=client(env,"c");
  for (const member of [a,b,c]) await enroll(reviewer,member);
  const created=await a(endpoint,{type:"question",title:"实验报告格式",body:"图表编号怎么写？",token:"lock-post"});
  const post=endpoint+"/"+created.data.id;
  const answer=await b(post+"/replies",{body:"按章节编号。",token:"before-lock"});
  assert.equal(answer.status,201,JSON.stringify(answer.data));
  const lockState=async ()=>(await b()).data.posts.find(p=>p.id===created.data.id).locked;
  const events=async ()=>(await env.DB.prepare("SELECT action FROM moderation_events WHERE target=? ORDER BY rowid")
    .bind(created.data.id).all()).results.map(event=>event.action);
  assert.equal(await lockState(),null);

  assert.equal((await c(post+"/lock",{locked:true})).status,403);
  assert.equal((await a(post+"/lock",{locked:"yes"})).status,400);

  // 作者关闭：新回答和追问都被拒；重复关闭无害；采纳、收藏照常；不写审核流水。
  assert.deepEqual((await a(post+"/lock",{locked:true})).data,{locked:"author"});
  assert.deepEqual((await a(post+"/lock",{locked:true})).data,{locked:"author"});
  assert.equal(await lockState(),"author");
  const blocked=await c(post+"/replies",{body:"我也想补充。",token:"after-lock"});
  assert.deepEqual([blocked.status,blocked.data.error],[409,"作者已关闭回复。"]);
  assert.equal((await a(post+"/replies",{body:"追问一下。",token:"follow-lock",parent:answer.data.id})).status,409);
  assert.equal((await b(post+"/replies",{body:"按章节编号。",token:"before-lock"})).data.id,answer.data.id);
  assert.equal((await a(post+"/accept",{replyId:answer.data.id})).status,200);
  assert.equal((await c(post+"/save",{saved:true})).status,200);
  assert.deepEqual(await events(),[]);

  assert.deepEqual((await a(post+"/lock",{locked:false})).data,{locked:null});
  assert.equal((await c(post+"/replies",{body:"我也想补充。",token:"after-lock"})).status,201);

  // 审核员关闭：作者不能重开，作者再关闭也不改变状态；只有审核员能重开，每次实际变化写一条流水。
  assert.deepEqual((await reviewer(post+"/lock",{locked:true})).data,{locked:"reviewer"});
  assert.deepEqual((await reviewer(post+"/lock",{locked:true})).data,{locked:"reviewer"});
  const held=await b(post+"/replies",{body:"再补一句。",token:"reviewer-lock"});
  assert.deepEqual([held.status,held.data.error],[409,"版务已关闭回复。"]);
  assert.equal((await a(post+"/lock",{locked:false})).status,403);
  assert.deepEqual((await a(post+"/lock",{locked:true})).data,{locked:"reviewer"});
  assert.deepEqual((await reviewer(post+"/lock",{locked:false})).data,{locked:null});
  assert.deepEqual((await reviewer(post+"/lock",{locked:false})).data,{locked:null});
  assert.deepEqual(await events(),["replies_locked","replies_unlocked"]);

  // 审核员可以把作者的关闭改成版务关闭。
  assert.deepEqual((await a(post+"/lock",{locked:true})).data,{locked:"author"});
  assert.deepEqual((await reviewer(post+"/lock",{locked:true})).data,{locked:"reviewer"});
  assert.equal((await a(post+"/lock",{locked:false})).status,403);
  assert.deepEqual(await events(),["replies_locked","replies_unlocked","replies_locked"]);
});

test("本机示例只在预览中生成，列表与回答标记示例身份",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1"};
  const reader=client(env,"reader");
  await enroll(client(env,"operator"),reader);
  const snapshot=(await reader()).data;
  assert.equal(snapshot.authMode,"preview");
  assert.equal(snapshot.posts.length,4);
  assert.ok(snapshot.posts.every(post=>post.example && post.attachment===null));
  assert.deepEqual(snapshot.circles.map(({name,example})=>[name,example]),[["考研交流",true],["保研交流",true]]);
  assert.equal(snapshot.posts.find(post=>post.id==="experience").type,"resource");
  assert.equal(snapshot.posts.find(post=>post.id==="experience").circle,"grad-recommendation-demo");
  assert.equal(snapshot.posts.find(post=>post.id==="campus-course").circle,"grad-exam-demo");
  const question=snapshot.posts.find(post=>post.id==="question");
  assert.equal(question.replies[0].example,true);
  assert.equal(question.replies[0].attachment,null);
});

test("正常差评、求助、隐私和违规招揽分别处理",()=>{
  assert.equal(moderate("王老师几次作业到期末才批。").decision,"allow");
  assert.equal(moderate("有人发‘刷单返利，加我微信’，我应该向谁举报？").decision,"allow");
  assert.equal(moderate("室友的私人电话是１３９００００００００").decision,"revise");
  assert.equal(moderate("联系号码 138 0123 4567").decision,"revise");
  assert.equal(moderate("林老师收钱给分。").decision,"revise");
});

test("发言风险规则匹配组合语境，保留普通交流和脱敏引用求助",()=>{
  const cases = [
    ["参与暑期实习","请问有哪些校园兼职，可以免费报名吗？","allow"],
    ["保研材料交流","今年如何准备推免材料？","allow"],
    ["引用求助","有人说「保研有内部名额」，我该去哪里举报？","allow"],
    ["两件事","我找兼职。租房合同要求预付押金。","allow"],
    ["保研合作","保\u200b研有内部名额，感兴趣的同学看这里。","review"],
    ["实习登记","实习要求预付报名费，确认后登记。","review"],
    ["消息转发","网传下周考试取消，请大家留意。","review"],
    ["共享资料","同学的联系方式会发到群里。","review"],
    ["招募信息","实习要求预付报名费，请拨打１３９００００００００。","revise"],
  ];
  for (const [title,body,decision] of cases) assert.equal(moderatePublication(title,body).decision,decision,title);
  const multi=moderatePublication("推免内部名额","实习要求预付报名费。");
  assert.equal(multi.priority,true);
  assert.match(multi.reason,/^优先复核.*升学.*求职/);
  assert.equal(moderatePublication("求职消息","实习预付报名费。实习预付报名费。").priority,false);
  assert.equal(moderatePublication("讨论实习","预付报名费。").decision,"allow");
  assert.equal(moderatePublication("","预付报名费针对实习。").decision,"review");
});

test("近期跨帖和回复累计提级，过期、已处理和重试不累计",async ()=>{
  const env=reviewerEnv();
  const a=client(env,"writer"), b=client(env,"other"), reviewer=client(env,"operator");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const safe=await b(endpoint,{type:"question",title:"跨校交流",body:"如何找暑期实习？",token:"safe-thread"});
  const thread=endpoint+"/"+safe.data.id;
  const fields={type:"discussion",title:"本机风险样例",body:"实习需要预付报名费。",token:"risk-1"};
  const [first,retry]=await Promise.all([a(endpoint,fields),a(endpoint,fields)]);
  assert.equal(first.status,201);
  assert.deepEqual(retry.data,first.data);
  assert.match(first.data.reason,/^风险待复核/);
  const second=await a(thread+"/replies",{body:fields.body,token:"risk-2"});
  assert.match(second.data.reason,/^风险待复核/);
  const third=await a(endpoint,{...fields,token:"risk-3"});
  assert.match(third.data.reason,/^优先复核.*近 24 小时/);
  const unrelated=await b(endpoint,{...fields,token:"risk-other"});
  assert.match(unrelated.data.reason,/^风险待复核/);
  const queue=(await reviewer(root+"/review")).data.pending;
  assert.equal(queue[0].id,third.data.id);
  assert.equal(queue[0].level,"priority");
  assert.ok(queue.slice(1).every(item=>item.level==="risk"));
  assert.equal((await a(endpoint,{...fields,body:"先查官方招聘网站。",token:"safe-new"})).data.decision,"allow");
  await env.DB.prepare("UPDATE posts SET date=? WHERE id=?")
    .bind(new Date(Date.now()-25*60*60_000).toISOString(),first.data.id).run();
  assert.equal((await reviewer(root+"/review/"+second.data.id,{verdict:"allow"})).status,200);
  const later=await a(endpoint,{...fields,token:"risk-4"});
  assert.match(later.data.reason,/^风险待复核/);
});

test("风险发言仅作者与审核员可见，通过后公开，退回、撤回与重试沿用原流程",async ()=>{
  const env=reviewerEnv();
  const a=client(env,"writer"), b=client(env,"reader"), reviewer=client(env,"operator");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const safe=await b(endpoint,{type:"question",title:"保研交流",body:"大家怎么准备材料？",token:"safe"});
  assert.equal(safe.data.decision,"allow");
  const draft={type:"discussion",title:"需要核对的推免消息",body:"消息声称推免有内部名额。",token:"held"};
  const held=await a(endpoint,draft);
  assert.equal(held.status,201);
  assert.equal(held.data.decision,"review");
  const id=held.data.id;
  assert.deepEqual((await a(endpoint,draft)).data,held.data);
  assert.ok(!(await a()).data.posts.some(item=>item.id===id));
  assert.equal((await a()).data.notices.find(item=>item.id===id).reason,held.data.reason);
  assert.ok(!(await b()).data.notices.some(item=>item.id===id));
  assert.equal((await b(endpoint+"/"+id)).status,404);
  assert.equal((await b(root+"/review")).status,403);
  assert.deepEqual((await reviewer(root+"/review")).data.pending.map(item=>item.id),[id]);
  assert.equal((await reviewer(root+"/review/"+id,{verdict:"allow"})).status,200);
  assert.equal((await reviewer(root+"/review/"+id,{verdict:"allow"})).status,409);
  assert.equal((await b(endpoint+"/"+id)).data.post.body,draft.body);

  const thread=endpoint+"/"+safe.data.id;
  const answer=await a(thread+"/replies",{body:"实习需要预付报名费。",token:"risk-reply"});
  assert.equal(answer.data.decision,"review");
  assert.ok(!(await b(thread)).data.post.replies.some(item=>item.id===answer.data.id));
  const reason="请补充有公开出处的招聘条件。";
  assert.equal((await reviewer(root+"/review/"+answer.data.id,{verdict:"revise",reason})).status,200);
  const returned=(await a()).data.notices.find(item=>item.id===answer.data.id);
  assert.equal(returned.decision,"revise");
  assert.equal(returned.reason,reason);
  assert.equal((await a(thread+"/replies",{body:"我先查招聘官网。",token:"corrected"})).data.decision,"allow");
  const withdrawal=await a(endpoint,{...draft,token:"withdraw-risk"});
  assert.equal((await a(endpoint+"/"+withdrawal.data.id+"/withdraw",{})).status,200);
  assert.equal((await reviewer(root+"/review")).data.pending.length,0);
});

test("官方发布按平台身份分别授权，前端提交的角色或邮箱不授予权限",async ()=>{
  const env={...reviewerEnv(),COMMUNITY_MENTORS:"mentor@example.test",COMMUNITY_DEVELOPERS:"dev@example.test"};
  const reviewer=client(env,"operator");
  for (const role of ["mentor","dev","student"]) await enroll(reviewer,client(env,role));
  const fields={title:"本周公告",body:"欢迎反馈课程体验。"};
  const write=(account,type,extra={})=>client(env,account)("/api/community/posts",{
    ...fields,type,token:account+"-"+type,...extra
  });
  assert.equal((await write("mentor","letter")).status,201);
  assert.equal((await write("mentor","release")).status,403);
  assert.equal((await write("dev","letter")).status,403);
  assert.equal((await write("dev","release")).status,201);
  assert.equal((await write("student","letter",{role:"mentor",email:"mentor@example.test"})).status,403);
  assert.equal((await client(env,"dev")("/api/community/review")).status,403);
  assert.equal((await client(env,"mentor")("/api/community/review")).status,403);
});

test("预开通绑定指定宗主，重复操作只记一次，撤销后保持停用",async ()=>{
  const env = {...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1",
    COMMUNITY_MENTORS:"mentor@example.test",COMMUNITY_PREVIEW_MENTOR_ID:"mentor"};
  const operator=client(env,"operator"), mentor=client(env,"mentor"), ordinary=client(env,"student");
  const invite=root+"/invite";
  assert.equal((await mentor()).data.user.admitted,false);
  const {user:student}=(await ordinary()).data;
  assert.equal((await ordinary(invite,{action:"open-mentor"})).status,403);
  for (const outcome of await Promise.all([
    operator(invite,{action:"open-mentor",account:student.id}),
    operator(invite,{action:"open-mentor"}),
  ])) assert.deepEqual(outcome.data,{mentorAccess:true});
  assert.equal((await ordinary()).data.user.admitted,false);
  const {user,role}=(await mentor()).data;
  assert.equal(user.admitted,true);
  assert.equal(role,"mentor");
  const events=await env.DB.prepare("SELECT action FROM moderation_events WHERE target=?").bind(user.id).all();
  assert.deepEqual(events.results.map(event=>event.action),["mentor_pilot_granted"]);
  env.COMMUNITY_PREVIEW_MENTOR_ID="another";
  assert.equal((await mentor()).data.user.admitted,false);
  env.COMMUNITY_PREVIEW_MENTOR_ID="mentor";
  assert.deepEqual((await operator(invite,{action:"stop-mentor"})).data,{mentorAccess:false});
  assert.equal((await mentor()).data.user.admitted,false);
  assert.equal((await mentor(endpoint,{type:"letter",title:"资格已停用",body:"这条不能发布。",token:"stopped"})).status,403);
});

test("四种排序、置顶和问答追问计数",()=>{
  const rows = [
    {id:"A",type:"question",publishedAt:1,lastActivityAt:90,recentParticipants:2,replies:[{},...Array(8).fill({parent:"answer"})]},
    {id:"B",type:"discussion",publishedAt:50,lastActivityAt:60,recentParticipants:3,replies:[{},{},{}]},
    {id:"C",type:"discussion",publishedAt:80,lastActivityAt:80,recentParticipants:0,replies:[]},
    {id:"D",type:"discussion",publishedAt:2,lastActivityAt:40,recentParticipants:1,replies:Array(6).fill({})},
    {id:"P",pinned:true,publishedAt:0,lastActivityAt:0,recentParticipants:0,replies:[]}
  ];
  const ids=order=>orderPosts(rows,order).map(p=>p.id).join("");
  assert.equal(replyCount(rows[0]),1);
  assert.equal(ids("active"),"PACBD"); assert.equal(ids("newest"),"PCBDA");
  assert.equal(ids("replies"),"PDBAC"); assert.equal(ids("hot"),"PBADC");
});

test("首页重点只展示一条宗主通讯和实际热门的选题，冷启动使用示例",()=>{
  const letter={id:"letter",type:"letter",author:"mentor",example:true,pinned:true};
  const example={id:"sample-topic",type:"discussion",example:true,recentParticipants:5};
  const release={id:"release",type:"release",author:"dev",pinned:true};
  const quiet={id:"quiet",type:"discussion",recentParticipants:0};
  const staff={id:"staff",type:"letter",author:"mentor"};
  const warm={id:"warm",type:"discussion",pinned:true,recentParticipants:1};
  const hot={id:"hot",type:"discussion",recentParticipants:3};
  assert.deepEqual(homeHighlights([release,letter,quiet,example]),[letter,example]);
  assert.deepEqual(homeHighlights([release,letter,example,staff,warm,hot]),[staff,hot]);
  assert.deepEqual(homeHighlights([release,quiet]),[]);
});

test("七天热度按公开回帖人去重，不泄露待审发言",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b"), c=client(env,"c");
  for (const member of [a,b,c]) await enroll(reviewer,member);
  const target=await a("/api/community/posts",{title:"大一学习",body:"每周做几次实验？",type:"discussion",token:"thread"});
  const id=target.data.id, path="/api/community/posts/"+id+"/replies";
  const old=await b(path,{body:"周末一次。",token:"r1"});
  await b(path,{body:"本周例外。",token:"r2",parent:old.data.id});
  await a(path,{body:"谢谢。",token:"r3"});
  const legacy=await c(path,{body:"留给审核员。",token:"r4"});
  await legacyPendingReply(env.DB,legacy.data.id);
  const read=async()=>(await b()).data.posts.find(p=>p.id===id);
  assert.equal((await read()).recentParticipants,2);
  await env.DB.prepare("UPDATE replies SET published=? WHERE post=? AND decision='allow'")
    .bind(new Date(Date.now()-8*86400000).toISOString(),id).run();
  const post=await read();assert.equal(post.recentParticipants,0);assert.equal(post.lastActivityAt,post.publishedAt);
});

test("邀请绑定账号，不能重用，过期、撤销和失败次数受限",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  const {user}=(await a()).data;
  assert.equal(user.admitted,false);
  assert.equal((await a(root+"/invite",{account:user.id})).status,403);
  const {code}=(await reviewer(root+"/invite",{account:user.id})).data;
  assert.match(code,/^[A-F0-9]{16}$/);
  assert.equal((await reviewer(root+"/invite",{account:user.id})).status,409);
  assert.equal((await b(root+"/verify",{code})).status,422);
  assert.equal((await a(root+"/verify",{code})).status,200);
  assert.equal((await a(root+"/verify",{code})).status,422);
  const verified=(await a()).data;
  assert.ok(verified.user.admitted);
  assert.ok(!JSON.stringify(verified).includes(code));
  const stored=await env.DB.prepare("SELECT code_hash,verified_at FROM pilot_members WHERE owner=?").bind(user.id).first();
  assert.equal(stored.code_hash,null);
  assert.ok(stored.verified_at);
  const account=(await b()).data.user.id;
  const other=(await reviewer(root+"/invite",{account})).data.code;
  for (let attempt=0;attempt<5;attempt++) {
    assert.equal((await b(root+"/verify",{code:other === "0".repeat(16) ? "1".repeat(16) : "0".repeat(16)})).status,422);
  }
  assert.equal((await b(root+"/verify",{code:other})).status,422);
  await env.DB.prepare("UPDATE pilot_members SET code_expires=0 WHERE owner=?").bind(account).run();
  const expiring=(await reviewer(root+"/invite",{account})).data.code;
  await env.DB.prepare("UPDATE pilot_members SET code_expires=0 WHERE owner=?").bind(account).run();
  assert.equal((await b(root+"/verify",{code:expiring})).status,422);
  const unused=(await reviewer(root+"/invite",{account})).data.code;
  assert.equal((await a(root+"/invite",{account,action:"revoke"})).status,403);
  assert.deepEqual((await reviewer(root+"/invite",{account,action:"revoke"})).data,{revoked:true});
  assert.equal((await b(root+"/verify",{code:unused})).status,422);
  await env.DB.prepare("UPDATE pilot_members SET verified_at=1 WHERE owner=?").bind(user.id).run();
  const expired=(await a()).data;
  assert.equal(expired.user.admitted,false);
  assert.deepEqual(expired.posts,[]);
  assert.deepEqual(expired.notices,[]);
});

test("试点成员可以创建并使用共享圈子，名称查重、违规预筛及访问隔离",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  const endpointCircles=root+"/circles";
  const fields={name:"跨校 AI 科研",description:"一起交流读论文和做科研记录的经验。"};
  assert.equal((await client(env)(endpointCircles,fields)).status,401);
  assert.equal((await a(endpointCircles,fields)).status,403);
  assert.equal((await b(endpoint+"/question/save",{saved:true})).status,403);
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  assert.deepEqual((await a()).data.circles.map(({id,example})=>[id,example]),[["ai",false],["research",false]]);
  assert.equal((await a(endpointCircles,{name:"仅一个词",description:"公开我的电话 13900000000"})).status,422);
  const attempts=await Promise.all([
    a(endpointCircles,fields),
    b(endpointCircles,{name:"跨校　ＡＩ科研",description:fields.description}),
  ]);
  assert.deepEqual(attempts.map(result=>result.status).sort(),[201,409]);
  const circle=attempts.find(result=>result.status===201).data;
  const topics={title:"第一次跟组读论文",body:"大家是怎样做读书记录的？",type:"question",token:"topic"};
  assert.equal((await b(endpoint,{...topics,circle:"unknown"})).status,400);
  const post=await b(endpoint,{...topics,circle:circle.id});
  assert.equal(post.status,201,JSON.stringify(post.data));
  const snapshot=(await a()).data;
  const listed=snapshot.circles.find(item=>item.id===circle.id);
  assert.equal(listed.description,fields.description);
  assert.equal(listed.example,false);
  assert.ok(!Object.hasOwn(listed,"owner"));
  assert.equal(snapshot.posts.find(item=>item.id===post.data.id).circle,circle.id);
  assert.equal((await b()).data.notices.find(item=>item.id===post.data.id).decision,"allow");
  assert.deepEqual((await client(env,"outsider")()).data.circles,[]);
});

test("政策出处、举报去重、撤回、下架和子回复同时不可见",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  await enroll(reviewer,a);await enroll(reviewer,b);
  const fields={title:"实验大学推免安排",body:"请到官网核对本届通知。",type:"discussion",token:"post",
    resource:"recommendation",policy:{school:"实验大学",department:"工学院",cohort:"2027 届",source:"https://yz.chsi.com.cn/tm/"}};
  assert.equal((await a(endpoint,{...fields,policy:{...fields.policy,source:"/relative"}})).status,400);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.equal((await reviewer(root+"/review/"+created.data.id,{verdict:"allow"})).status,409);
  assert.deepEqual((await b()).data.posts.find(p=>p.id===created.data.id).policy,fields.policy);
  const post=endpoint+"/"+created.data.id;
  const answer=await b(post+"/replies",{body:"补充公开原文链接。",token:"answer"});
  const child=await a(post+"/replies",{body:"已读，谢谢。",token:"child",parent:answer.data.id});
  const pending=await a(post+"/replies",{body:"待审的追问。",token:"pending",parent:child.data.id});
  await legacyPendingReply(env.DB,pending.data.id);
  assert.equal((await a(post+"/report",{reason:"policy",replyId:answer.data.id})).status,200);
  assert.equal((await a(post+"/report",{reason:"policy",replyId:answer.data.id})).status,200);
  assert.equal((await b(post+"/report",{reason:"spam",replyId:child.data.id})).status,200);
  assert.equal((await a(post+"/hide",{reason:"经核对需下架。",replyId:answer.data.id})).status,403);
  assert.equal((await a(post+"/withdraw",{replyId:answer.data.id})).status,409);
  assert.equal((await reviewer(root+"/review")).data.reports.length,2);
  assert.equal((await reviewer(post+"/hide",{reason:"经核对需下架。",replyId:answer.data.id})).status,200);
  assert.deepEqual((await b()).data.posts.find(p=>p.id===created.data.id).replies,[]);
  assert.equal((await reviewer(root+"/review/"+pending.data.id,{verdict:"allow"})).status,409);
  assert.equal((await a()).data.notices.find(n=>n.id===pending.data.id).decision,"closed");
  assert.equal((await reviewer(root+"/review")).data.reports.length,0);
  const queue=(await reviewer(root+"/review")).data.processed;
  assert.equal(queue.length,2);
  assert.ok(queue.every(report=>report.action==="report_hidden" && report.operator && report.explanation));
  const own=(await a(root+"/reports/mine")).data.reports;
  assert.equal(own.length,1);
  assert.equal(own[0].action,"report_hidden");
  assert.equal(own[0].closed,1);
  assert.equal(own[0].operator,undefined);
  assert.equal((await b(root+"/reports/mine")).data.reports[0].closed,1);
  assert.equal((await a(post+"/report",{reason:"policy",replyId:answer.data.id})).data.status,"resolved");
  assert.equal((await a(post+"/restore",{reason:"尝试恢复。",replyId:answer.data.id})).status,403);
  assert.equal((await reviewer(post+"/restore",{reason:"复核后恢复。",replyId:answer.data.id})).status,200);
  assert.equal((await b(post)).data.post.replies.length,2);
  assert.equal((await reviewer(post+"/restore",{reason:"重复操作。",replyId:answer.data.id})).status,409);
  assert.equal((await a(post+"/withdraw",{})).status,200);
  assert.ok(!(await b()).data.posts.some(p=>p.id===created.data.id));
  assert.equal((await b(post+"/replies",{body:"已撤回。",token:"missing"})).status,404);
  const audit=await env.DB.prepare("SELECT action FROM moderation_events WHERE target=? ORDER BY rowid").bind(created.data.id).all();
  assert.deepEqual(audit.results.map(r=>r.action),["withdrawn"]);
});

test("作者可编辑原帖并保留链接与采纳，过期草稿无法覆盖更新",async ()=>{
  const env = reviewerEnv(), reviewer = client(env,"operator"), a = client(env,"a"), b = client(env,"b");
  await enroll(reviewer,a); await enroll(reviewer,b);
  const fields = {title:"选课建议",body:"请分享这门课程的作业安排。",type:"question",token:"edit-fixture"};
  const created = await a(endpoint,fields);
  assert.equal(created.status,201);
  const path = endpoint+"/"+created.data.id;
  const reply = await b(path+"/replies",{body:"每周有一次练习。",token:"edit-reply"});
  assert.equal((await a(path+"/accept",{replyId:reply.data.id})).status,200);
  const revision = {title:"选课与作业建议",body:"想了解作业安排和讨论环节。",original:{title:fields.title,body:fields.body}};
  assert.equal((await b(path+"/edit",revision)).status,404);
  assert.equal((await a(path+"/edit",revision)).data.id,created.data.id);
  assert.equal((await a(path+"/edit",revision)).status,200);
  assert.equal((await a(path+"/edit",{...revision,body:"旧页面的其他修改。"})).status,409);
  const result = (await b(path)).data.post;
  assert.equal(result.title,revision.title);
  assert.equal(result.body,revision.body);
  assert.equal(result.accepted,reply.data.id);
  assert.equal(result.replies.length,1);
});

test("拒绝跨来源、非 JSON 和超限请求，账号写入限频且私有响应禁缓存",async context=>{
  const now=Date.now();
  context.mock.method(Date,"now",()=>now);
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a");
  await enroll(reviewer,a);
  const fields={type:"discussion",title:"测试标题",body:"正常的合成正文。",token:"demo"};
  assert.equal((await a(endpoint,fields,{Origin:"https://elsewhere.test"})).status,403);
  assert.equal((await a(endpoint,fields,{"Sec-Fetch-Site":"same-site"})).status,403);
  assert.equal((await a(endpoint,fields,{"Content-Type":"text/plain"})).status,415);
  assert.equal((await a(endpoint,{...fields,body:"x".repeat(33_000)})).status,413);
  assert.match((await a()).headers.get("Cache-Control"),/no-store/);
  let latest;
  for (let attempt=0;attempt<25;attempt++) latest=await a(endpoint,{...fields,token:"token-"+attempt});
  assert.equal(latest.status,429);
});

test("只可编辑本人资料，社区 ID 唯一，昵称变更保留原帖和主页归属",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  const guest=client(env), outside=client(env,"outside");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const before=(await a()).data.user.profile, other=(await b()).data.user.profile;
  const page=root+"/profiles/"+before.id;
  assert.notEqual(before.id,other.id);
  assert.equal((await guest(page)).status,401);
  assert.equal((await outside(page)).status,403);
  assert.equal((await outside(root+"/profile",{name:"访客",handle:"visitor"})).status,403);
  const post=await a(endpoint,{title:"实验记录交流",body:"这学期大家怎样记录实验？",type:"question",token:"profile-post"});
  assert.equal(post.status,201);
  assert.equal((await a(root+"/profile",{name:"研习同学",handle:"短 ID"})).status,400);
  const edited=await a(root+"/profile",{name:"研习同学",handle:"notes_a",owner:(await b()).data.user.id,role:"mentor"});
  assert.equal(edited.status,200);
  assert.equal(edited.data.id,before.id);
  assert.equal((await a()).data.role,"member");
  assert.equal((await b()).data.user.profile.handle,other.handle);
  assert.equal((await b(root+"/profile",{name:"另一位同学",handle:"NOTES_A"})).status,409);
  const lookup=await b(page);
  assert.deepEqual(lookup.data,{id:before.id,handle:"notes_a",name:"研习同学",avatarUrl:null,bio:"",school:"",department:""});
  const published=(await b()).data.posts.find(item=>item.id===post.data.id);
  assert.equal(published.authorName,"研习同学");
  assert.equal(published.profileId,before.id);
  assert.equal(published.owner,null);
  assert.deepEqual((await a()).data.notices.map(item=>item.id),[post.data.id]);
});

test("头像受成员权限保护，更新后旧地址失效，错误格式和超限文件被拒绝",async ()=>{
  const env={...reviewerEnv(),AVATARS:createObjectStore()};
  const reviewer=client(env,"operator");
  await enroll(reviewer,client(env,"a"));
  await enroll(reviewer,client(env,"b"));
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOX0AAAAASUVORK5CYII=","base64");
  function image(path,name,body,overrides={}) {
    const headers=new Headers({Origin:"https://community.test","Content-Type":"image/png",...overrides});
    return api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,body}),env,fixtureUser(name));
  }
  const upload=root+"/profile/avatar";
  assert.equal((await image(upload,null,png)).status,401);
  assert.equal((await image(upload,"outside",png)).status,403);
  assert.equal((await image(upload,"a",png,{Origin:"https://elsewhere.test"})).status,403);
  assert.equal((await image(upload,"a",png,{"Content-Type":"image/svg+xml"})).status,415);
  assert.equal((await image(upload,"a",new Uint8Array(64))).status,422);
  assert.equal((await image(upload,"a",new Uint8Array(193*1024))).status,413);
  const first=await image(upload,"a",png);
  assert.equal(first.status,200);
  const initial=(await first.json()).avatarUrl;
  assert.equal((await image(initial,null)).status,401);
  assert.equal((await image(initial,"outside")).status,403);
  const visible=await image(initial,"b");
  assert.equal(visible.status,200);
  assert.equal(visible.headers.get("Content-Type"),"image/png");
  assert.match(visible.headers.get("Cache-Control"),/no-store/);
  assert.deepEqual(Buffer.from(await visible.arrayBuffer()),png);
  const updated=await image(upload,"a",png);
  assert.equal(updated.status,200);
  const latest=(await updated.json()).avatarUrl;
  assert.notEqual(initial,latest);
  assert.equal((await image(initial,"b")).status,404);
  assert.equal((await client(env,"a")()).data.user.profile.avatarUrl,latest);
  assert.equal((await client(env,"b")()).data.user.profile.avatarUrl,null);
});

function attachmentClient(env) {
  function send(path, name, body, origin="https://community.test") {
    const headers=new Headers({Origin:origin});
    return api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,body}),env,fixtureUser(name));
  }
  function submit(path, name, fields, attachments, origin) {
    const body=new FormData();
    body.set("content",JSON.stringify(fields));
    for (const attachment of attachments) body.append("attachment",attachment);
    return send(path,name,body,origin);
  }
  return {send,submit};
}

test("帖子附件检查来源、文件和入会权限，重试去重，撤回后停止下载",async context=>{
  const env={...reviewerEnv(),ATTACHMENTS:createObjectStore()};
  const reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const puts=context.mock.method(env.ATTACHMENTS,"put");
  const fields={type:"question",title:"读书提纲",body:"这是我整理的研读计划，欢迎交流。",token:"with-file"};
  const bytes=Buffer.from("%PDF-1.4\n%%EOF\n");
  const file=new File([bytes],"研读计划.pdf",{type:"application/pdf"});
  const {send,submit}=attachmentClient(env);
  const create=(name, files=[file], origin)=>submit(endpoint,name,fields,files,origin);

  assert.equal((await create(null)).status,401);
  assert.equal((await create("outside")).status,403);
  assert.equal((await create("a",[file],"https://elsewhere.test")).status,403);
  assert.equal((await create("a",[file,file])).status,400);
  assert.equal((await create("a",[new File([bytes],"研读计划.zip")])).status,415);
  assert.equal((await create("a",[new File(["普通文本"],"研读计划.pdf")])).status,415);
  assert.equal((await create("a",[new File([],"研读计划.pdf")])).status,400);
  assert.equal((await create("a",[new File([bytes,new Uint8Array(attachmentLimit)],"过大的笔记.pdf")])).status,413);
  assert.equal((await create("a",[new File([bytes],"私人电话13900000000.pdf")])).status,422);
  assert.equal(puts.mock.callCount(),0);
  assert.ok(!(await b()).data.posts.some(post=>post.title===fields.title));

  const [created,retry]=await Promise.all([create("a"),create("a")]);
  assert.equal(created.status,201);
  assert.equal(retry.status,201);
  const {id,decision}=await created.json();
  assert.equal((await retry.json()).id,id);
  assert.equal(decision,"allow");
  const storedKeys=puts.mock.calls.map(call=>call.arguments[0]).filter(key=>env.ATTACHMENTS.get(key));
  assert.deepEqual(storedKeys,[id]);
  const entry=(await b()).data.posts.find(post=>post.id===id);
  assert.deepEqual(entry.attachment,{name:file.name,size:file.size});
  const download=endpoint+"/"+id+"/attachment";
  assert.equal((await send(download,null)).status,401);
  assert.equal((await send(download,"outside")).status,403);
  const response=await send(download,"b");
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Content-Type"),"application/octet-stream");
  assert.match(response.headers.get("Content-Disposition"),/^attachment/);
  assert.ok(response.headers.get("Content-Disposition").includes(encodeURIComponent(file.name)));
  assert.match(response.headers.get("Cache-Control"),/no-store/);
  assert.equal(response.headers.get("X-Content-Type-Options"),"nosniff");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  const account=(await b()).data.user.id;
  assert.equal((await a(root+"/invite",{account,action:"suspend"})).status,403);
  assert.deepEqual((await reviewer(root+"/invite",{account,action:"suspend"})).data,{suspended:true});
  assert.equal((await reviewer(root+"/invite",{account,action:"suspend"})).status,409);
  const stopped=(await b()).data;
  assert.equal(stopped.user.admitted,false);
  assert.deepEqual(stopped.posts,[]);
  assert.equal((await b(endpoint+"/"+id+"/replies",{body:"访问已停用。",token:"stopped"})).status,403);
  assert.equal((await send(download,"b")).status,403);
  assert.equal((await send(download,"a")).status,200);
  const log=await env.DB.prepare("SELECT action FROM moderation_events WHERE target=?").bind(account).all();
  assert.deepEqual(log.results.map(item=>item.action).sort(),["invite_issued","membership_suspended"]);
  assert.equal((await a(endpoint+"/"+id+"/withdraw",{})).status,200);
  assert.ok(!(await a()).data.posts.some(post=>post.id===id));
  assert.equal((await send(download,"a")).status,404);
});

test("回答和追问可附文件，文件跟随回复及其上级的可见性",async ()=>{
  const env={...reviewerEnv(),ATTACHMENTS:createObjectStore()};
  const reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const {send,submit}=attachmentClient(env);
  const topic=await a(endpoint,{type:"question",title:"学期回顾",body:"有整理学习经验的模板吗？",token:"topic"});
  const post=endpoint+"/"+topic.data.id, replies=post+"/replies";
  const bytes=Buffer.from("%PDF-1.4\n%%EOF\n");
  const file=new File([bytes],"读书笔记模板.pdf",{type:"application/pdf"});
  const reply={body:"可以参考我的课后复盘模板。",token:"first"};

  assert.equal((await submit(replies,"outside",reply,[file])).status,403);
  assert.equal((await submit(replies,"b",{...reply,body:"交钱锁定保研名额，先付定金。"},[file])).status,422);
  const created=await submit(replies,"b",reply,[file]);
  assert.equal(created.status,201);
  const answer=await created.json();
  assert.equal(answer.decision,"allow");
  const child=await submit(replies,"a",{body:"我也补一份本学期的模板。",parent:answer.id,token:"child"},[file]);
  assert.equal(child.status,201);
  const {id:childId}=await child.json();
  const {posts}=(await a()).data;
  const entries=posts.find(item=>item.id===topic.data.id).replies;
  assert.deepEqual(entries.map(item=>item.attachment),Array(2).fill({name:file.name,size:file.size}));
  assert.equal(entries.find(item=>item.id===childId).parent,answer.id);

  const download=replies+"/"+answer.id+"/attachment";
  const childDownload=replies+"/"+childId+"/attachment";
  assert.equal((await send(download,null)).status,401);
  assert.equal((await send(download,"outside")).status,403);
  assert.equal((await send(endpoint+"/question/replies/"+answer.id+"/attachment","b")).status,404);
  const visible=await send(download,"a");
  assert.equal(visible.status,200);
  assert.ok(visible.headers.get("Content-Disposition").includes(encodeURIComponent(file.name)));
  assert.deepEqual(Buffer.from(await visible.arrayBuffer()),bytes);
  assert.equal((await send(childDownload,"b")).status,200);
  assert.equal((await reviewer(post+"/hide",{replyId:answer.id,reason:"已处理举报。"})).status,200);
  assert.deepEqual((await a()).data.posts.find(item=>item.id===topic.data.id).replies,[]);
  assert.equal((await send(download,"a")).status,404);
  assert.equal((await send(childDownload,"b")).status,404);
});

test("快照只带最近活跃的一页，更早的帖子按游标继续取，单帖可以直达",async ()=>{
  const env=reviewerEnv(), db=env.DB;
  const guest=client(env), a=client(env,"student_a"), b=client(env,"student_b"), c=client(env,"student_c");
  const reviewer=client(env,"operator");
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  const ids=[];
  for (let i=0;i<5;i++) {
    const made=await a(endpoint,{type:"question",title:"分页测试"+i,body:"第"+i+"篇",token:"page-"+i});
    assert.equal(made.status,201,JSON.stringify(made.data));
    const date=`2020-01-0${i+1}T08:00:00.000Z`;
    await db.prepare("UPDATE posts SET date=?,published=? WHERE id=?").bind(date,date,made.data.id).run();
    ids.push(made.data.id);
  }
  // 最早的一篇收到新回复后，按最近活跃排到最前面。
  assert.equal((await b(endpoint+"/"+ids[0]+"/replies",{body:"补充一个回答",token:"bump"})).status,201);

  const whole=(await a()).data;
  assert.equal(whole.postsCursor,null);
  assert.equal(whole.posts.length,5);

  const seen=[];
  let cursor="", pages=0;
  do {
    const page=await a(endpoint+"?sort=active&limit=2"+(cursor ? "&cursor="+encodeURIComponent(cursor) : ""));
    assert.equal(page.status,200,JSON.stringify(page.data));
    assert.ok(page.data.posts.length<=2);
    seen.push(...page.data.posts.map(post=>post.id));
    cursor=page.data.cursor; pages++;
  } while (cursor);
  assert.equal(pages,3);
  assert.deepEqual(seen,[ids[0],ids[4],ids[3],ids[2],ids[1]]);
  const [first]=(await a(endpoint+"?limit=1")).data.posts;
  assert.equal(first.replies.length,1);
  assert.equal(first.replies[0].body,"补充一个回答");

  // 窗口之外的置顶帖照样出现在第一页；收藏列表不受窗口影响。
  await db.prepare("UPDATE posts SET pinned=1 WHERE id=?").bind(ids[2]).run();
  assert.equal((await a(endpoint+"/"+ids[1]+"/save",{saved:true})).status,200);
  const user=whole.user;
  const small=await snapshot(db,{id:user.id,name:user.name,role:"member"},true,"sites",2);
  assert.deepEqual(small.posts.map(post=>post.id).sort(),[ids[0],ids[4],ids[2]].sort());
  assert.ok(small.postsCursor);
  assert.deepEqual(small.saved,[ids[1]]);
  const next=await a(endpoint+"?limit=2&cursor="+encodeURIComponent(small.postsCursor));
  assert.deepEqual(next.data.posts.map(post=>post.id),[ids[3],ids[2]]);

  const single=await a(endpoint+"/"+ids[1]);
  assert.equal(single.status,200);
  assert.equal(single.data.post.title,"分页测试1");
  assert.equal(single.data.post.owner,user.id);
  assert.equal((await b(endpoint+"/"+ids[1])).data.post.owner,null);

  for (const query of ["?cursor=abc","?cursor="+encodeURIComponent("[1,2]"),"?sort=newest","?limit=0","?limit=201","?limit=2.5"]) {
    assert.equal((await a(endpoint+query)).status,400,query);
  }
  assert.equal((await guest(endpoint)).status,401);
  assert.equal((await c(endpoint)).status,403);
  assert.equal((await c(endpoint+"/"+ids[1])).status,403);
  assert.equal((await a(endpoint+"/p-missing")).status,404);
  assert.equal((await a(endpoint+"/"+ids[1]+"/withdraw",{})).status,200);
  assert.equal((await a(endpoint+"/"+ids[1])).status,404);
  assert.deepEqual((await a()).data.saved,[]);
});

test("审核与举报队列按稳定游标遍历同时间记录，处置后可继续加载",async ()=>{
  const env=reviewerEnv(), monitor=client(env,"operator"), member=client(env,"member");
  const operator=(await monitor()).data.user.id;
  const date="2026-12-02T02:00:00.000Z";
  const later="2026-12-02T02:01:00.000Z";
  const earlier="2026-12-02T01:59:00.000Z";
  const post=(id,decision,when,owner="author")=>env.DB.prepare(`INSERT INTO posts(id,type,author,author_name,
    title,body,date,owner,decision) VALUES(?,'discussion','author','测试作者',?,'测试内容',?,?,?)`)
    .bind(id,id,when,owner,decision);
  const report=(id,postId,when,closed=0)=>env.DB.prepare(`INSERT INTO reports(id,post,reporter,reason,date,closed)
    VALUES(?,?,?,'spam',?,?)`).bind(id,postId,id,when,closed);
  const suffix=Array.from({length:104},(_,index)=>String(index).padStart(3,"0"));
  const pendingIds=suffix.map(id=>"p-test-"+id), reportIds=suffix.map(id=>"f-test-"+id);
  await env.DB.batch([
    post("p-public","allow",date),
    post("p-hidden","hidden",date),
    post("p-own","review",date,operator),
    ...pendingIds.map(id=>post(id,"review",date)),
    post("p-priority","review",later),
    env.DB.prepare("UPDATE posts SET reason='优先复核 · 本机测试' WHERE id='p-priority'"),
    ...reportIds.map(id=>report(id,"p-public",date)),
    report("f-hidden","p-hidden",date),
    report("f-closed","p-public",date,1),
    env.DB.prepare(`INSERT INTO replies(id,post,owner,author,author_name,date,body,decision)
      VALUES('r-test','p-public','author','author','测试作者',?,'待审核的旧回复','review')`).bind(date),
  ]);
  const path=root+"/review";
  const first=(await monitor(path)).data;
  assert.deepEqual(first.pending.map(item=>item.id),["p-priority",...pendingIds.slice(0,99)]);
  assert.deepEqual(first.reports.map(item=>item.id),reportIds.slice(0,100));
  assert.ok(first.cursors.pending && first.cursors.reports);
  const pageUrl=(kind,cursor)=>path+"/page?"+new URLSearchParams({queue:kind,cursor});
  assert.equal((await member(pageUrl("reports",first.cursors.reports))).status,403);
  assert.equal((await monitor(pageUrl("pending",first.cursors.reports))).status,400);
  assert.equal((await monitor(pageUrl("pending","pending:"+JSON.stringify([date,pendingIds[98]])))).status,400);
  assert.equal((await monitor(pageUrl("reports","reports:not-json"))).status,400);
  assert.equal((await monitor(path+"/page?queue=unknown")).status,400);
  assert.equal((await monitor(path+"/page")).status,400);
  assert.equal((await monitor(path+"/"+pendingIds[98],{verdict:"allow"})).status,200);
  assert.equal((await monitor(root+"/reports/"+reportIds[99]+"/dismiss",{})).status,200);
  await env.DB.batch([post("p-earlier","review",earlier),post("p-later","review",later),report("f-later","p-public",later)]);
  const pending=(await monitor(pageUrl("pending",first.cursors.pending))).data;
  const reports=(await monitor(pageUrl("reports",first.cursors.reports))).data;
  assert.deepEqual(pending.pending.map(item=>item.id),[...pendingIds.slice(99),"r-test","p-later"]);
  assert.deepEqual(reports.reports.map(item=>item.id),[...reportIds.slice(100),"f-later"]);
  assert.equal(pending.reports,undefined);
  assert.deepEqual(pending.cursors,{pending:null});
  assert.deepEqual(reports.cursors,{reports:null});
  const refreshed=(await monitor(path)).data;
  assert.deepEqual(refreshed.pending.slice(0,2).map(item=>item.id),["p-priority","p-earlier"]);
  assert.ok(!refreshed.reports.some(item=>item.id===reportIds[99]));
});

test("话题征集保留旧帖子，独立统计支持与讨论，宗主答疑双向回链",async ()=>{
  const env={...reviewerEnv(),YIMEN_PREVIEW_ACCOUNTS:"1",
    COMMUNITY_MENTORS:"mentor@example.test",COMMUNITY_PREVIEW_MENTOR_ID:"mentor"};
  const reviewer=client(env,"operator"), mentor=client(env,"mentor"), a=client(env,"a"), b=client(env,"b");
  const topics=root+"/topics";
  assert.equal((await client(env)(topics)).status,401);
  assert.equal((await a(topics)).status,403);
  assert.equal((await reviewer(root+"/invite",{action:"open-mentor"})).status,200);
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  assert.equal((await a(topics+"/rounds",{title:"本周选题"})).status,403);
  const round=await mentor(topics+"/rounds",{title:"本周选题"});
  assert.equal(round.status,201);
  const topicRound=round.data.id;
  assert.equal((await mentor(topics+"/rounds",{title:"另一轮"})).status,409);
  const fields={type:"discussion",body:"想请老师分享具体做法。"};
  const create=(client,title,token,extra)=>client(endpoint,{...fields,title,token,...extra});
  const [one,two,legacy]=await Promise.all([
    create(a,"资助申请的经验","one",{topicRound}),create(b,"如何准备科研初面","two",{topicRound}),create(a,"以往的讨论","legacy",{}),
  ]);
  assert.deepEqual([one.status,two.status,legacy.status],[201,201,201]);
  const first=one.data.id, second=two.data.id;
  const topicRoute=id=>topics+"/posts/"+id;
  assert.deepEqual((await a(topicRoute(legacy.data.id))).data,{topic:null,source:null});
  const support=topicRoute(first)+"/support";
  const votes=await Promise.all([a(support,{supported:true}),a(support,{supported:true}),b(support,{supported:true})]);
  assert.deepEqual(votes.map(result=>result.status),[200,200,200]);
  assert.equal((await a(support,{supported:false})).status,200);
  assert.equal((await a(support,{supported:true})).status,200);
  const replyPath=endpoint+"/"+second+"/replies";
  const visible=await a(replyPath,{body:"我也想了解。",token:"a1"});
  assert.equal(visible.status,201);
  assert.equal((await a(replyPath,{body:"还有材料准备。",token:"a2"})).status,201);
  assert.equal((await b(replyPath,{body:"可以从经验谈起。",parent:visible.data.id,token:"b1"})).status,201);
  const board=(await a(topics)).data;
  assert.deepEqual(board.topics.map(item=>[item.id,item.supports,item.participants]),[[first,2,0],[second,0,2]]);
  assert.deepEqual((await b(topics+"?sort=participants")).data.topics.map(item=>item.id),[second,first]);
  assert.equal((await a(topicRoute(first)+"/select",{})).status,403);
  assert.equal((await mentor(topicRoute(first)+"/select",{})).status,200);
  const answer=await mentor(endpoint,{type:"letter",title:"关于资助申请",body:"请从公开办事指南核对材料。",token:"answer",answersTopic:first});
  assert.equal(answer.status,201);
  assert.equal((await b(topicRoute(first))).data.topic.answerId,answer.data.id);
  assert.equal((await b(topicRoute(answer.data.id))).data.source.id,first);
  assert.equal((await mentor(endpoint+"/"+answer.data.id+"/withdraw",{})).status,200);
  assert.equal((await b(topicRoute(first))).data.topic.answerId,null);
  assert.equal((await b(topicRoute(answer.data.id))).data.source,null);
  assert.equal((await mentor(topics+"/rounds/"+topicRound+"/close",{})).status,200);
  assert.equal((await a(support,{supported:false})).status,409);
  assert.equal((await create(a,"结束后的议题","closed",{topicRound})).status,409);
  assert.equal((await a(topics+"?round="+topicRound)).data.rounds[0].closed,true);
  assert.equal((await b(replyPath,{body:"结束后继续补充。",token:"after"})).status,201);
});
