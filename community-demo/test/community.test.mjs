import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";
import { moderate } from "../server/moderate.js";
import { orderPosts, replyCount } from "../ui/feedSort.js";

const root="/api/community";
const endpoint=root+"/posts";
const reviewerEnv=()=>({DB:database(),COMMUNITY_REVIEWERS:"operator@example.test"});

function client(env,name) {
  return async (path=root,body,overrides={})=>{
    const headers=new Headers({Origin:"https://community.test"});
    if (name) {
      headers.set("oai-authenticated-user-id",name);
      headers.set("oai-authenticated-user-email",name+"@example.test");
    }
    if (body !== undefined) headers.set("Content-Type","application/json");
    for (const [key,value] of Object.entries(overrides)) headers.set(key,value);
    const r=await api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,
      body:body === undefined ? undefined : JSON.stringify(body)}),env);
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

async function approve(reviewer, id) {
  const result=await reviewer(root+"/review/"+id,{verdict:"allow"});
  assert.equal(result.status,200,JSON.stringify(result.data));
}

test("匿名阅读、两位登录者发帖互回、重试、采纳、收藏和审核隔离",async ()=>{
  const env=reviewerEnv();
  const guest=client(env), a=client(env,"student_a"), b=client(env,"student_b"), reviewer=client(env,"operator");
  const fields={type:"question",title:"课程作业安排",body:"大家更习惯哪一种作业？",token:"test-post"};
  const sample=await guest();
  assert.equal(sample.data.authMode,"sites");assert.equal(sample.data.user,null);assert.equal(sample.data.posts.length,8);
  assert.equal((await guest(endpoint,fields)).status,401);
  assert.equal((await a(endpoint,fields)).status,403);
  assert.equal((await a("/api/community/role",{role:"dev"})).status,404);
  await enroll(reviewer,a);
  await enroll(reviewer,b);
  assert.equal((await a(endpoint,{...fields,type:"letter"})).status,403);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.equal(created.data.decision,"review");
  assert.equal((await a(endpoint,fields)).data.id,created.data.id);
  const post=endpoint+"/"+created.data.id;
  assert.ok(!(await guest()).data.posts.some(p=>p.id===created.data.id));
  assert.equal((await b(post+"/replies",{body:"等候审核",token:"wait"})).status,404);
  await approve(reviewer,created.data.id);
  const answer=await b(post+"/replies",{body:"我喜欢每周反馈。",token:"answer"});
  assert.equal(answer.data.decision,"review");
  assert.equal((await a(post+"/accept",{replyId:answer.data.id})).status,400);
  await approve(reviewer,answer.data.id);
  const reply=await a(post+"/replies",{body:"谢谢，多久答疑一次？",token:"follow",parent:answer.data.id});
  assert.equal(reply.status,201,JSON.stringify(reply.data));
  await approve(reviewer,reply.data.id);
  assert.equal((await b(post+"/accept",{replyId:answer.data.id})).status,403);
  assert.equal((await a(post+"/accept",{replyId:answer.data.id})).status,200);
  assert.equal((await b(post+"/save",{saved:true})).status,200);
  assert.ok((await b()).data.saved.includes(created.data.id));assert.deepEqual((await a()).data.saved,[]);
  const visible=(await guest()).data.posts.find(p=>p.id===created.data.id);
  assert.equal(visible.replies[1].parent,answer.data.id);assert.equal(visible.accepted,answer.data.id);
  assert.equal(visible.owner,null);assert.ok(!JSON.stringify(visible).includes("example.test"));
  assert.equal((await a(post+"/replies",{body:"交钱锁定保研名额，先付定金。",token:"sale"})).status,422);
  const queued=await a(post+"/replies",{body:"林老师收钱给分。",token:"review"});
  assert.equal(queued.data.decision,"review");
  assert.equal((await a()).data.notices[0].id,queued.data.id);
  assert.ok(!(await b()).data.notices.some(item=>item.id===queued.data.id));
  assert.ok(!JSON.stringify((await guest()).data).includes("收钱给分"));
  assert.equal((await b("/api/community/review")).status,403);
  assert.equal((await reviewer("/api/community/review")).data.pending[0].id,queued.data.id);
  const reason="请用脱敏方式描述并补充来源。";
  assert.equal((await reviewer(root+"/review/"+queued.data.id,{verdict:"revise",reason})).status,200);
  const returned=(await a()).data.notices.find(item=>item.id===queued.data.id);
  assert.equal(returned.decision,"revise");assert.equal(returned.reason,reason);
  assert.equal(returned.post,created.data.id);
  const corrected=await a(post+"/replies",{body:"我在哪里反馈评分疑问？",token:"corrected"});
  await approve(reviewer,corrected.data.id);
  assert.ok(JSON.stringify((await guest()).data).includes("反馈评分疑问"));
});

test("正常差评、求助、隐私和违规招揽分别处理",()=>{
  assert.equal(moderate("王老师几次作业到期末才批。").decision,"allow");
  assert.equal(moderate("有人发‘刷单返利，加我微信’，我应该向谁举报？").decision,"allow");
  assert.equal(moderate("室友的私人电话是１３９００００００００").decision,"revise");
  assert.equal(moderate("联系号码 138 0123 4567").decision,"revise");
  assert.equal(moderate("林老师收钱给分。").decision,"review");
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

test("七天热度按公开回帖人去重，不泄露待审发言",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b"), c=client(env,"c"), guest=client(env);
  for (const member of [a,b,c]) await enroll(reviewer,member);
  const target=await a("/api/community/posts",{title:"大一学习",body:"每周做几次实验？",type:"discussion",token:"thread"});
  const id=target.data.id, path="/api/community/posts/"+id+"/replies";
  await approve(reviewer,id);
  const old=await b(path,{body:"周末一次。",token:"r1"});
  await approve(reviewer,old.data.id);
  const nested=await b(path,{body:"本周例外。",token:"r2",parent:old.data.id});
  await approve(reviewer,nested.data.id);
  const thanks=await a(path,{body:"谢谢。",token:"r3"});
  await approve(reviewer,thanks.data.id);
  await c(path,{body:"留给审核员。",token:"r4"});
  const read=async()=>(await guest()).data.posts.find(p=>p.id===id);
  assert.equal((await read()).recentParticipants,2);
  await env.DB.prepare("UPDATE replies SET published=? WHERE post=? AND decision='allow'")
    .bind(new Date(Date.now()-8*86400000).toISOString(),id).run();
  const post=await read();assert.equal(post.recentParticipants,0);assert.equal(post.lastActivityAt,post.publishedAt);
});

test("手机号核验绑定账号，码不可重用，过期和失败次数受限",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b");
  const {user}=(await a()).data;
  assert.equal(user.phoneVerified,false);
  assert.equal((await a(root+"/invite",{account:user.id})).status,403);
  const {code}=(await reviewer(root+"/invite",{account:user.id})).data;
  assert.match(code,/^[A-F0-9]{16}$/);
  assert.equal((await reviewer(root+"/invite",{account:user.id})).status,409);
  assert.equal((await b(root+"/verify",{code})).status,422);
  assert.equal((await a(root+"/verify",{code})).status,200);
  assert.equal((await a(root+"/verify",{code})).status,422);
  const verified=(await a()).data;
  assert.ok(verified.user.phoneVerified);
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
  await env.DB.prepare("UPDATE pilot_members SET verified_at=1 WHERE owner=?").bind(user.id).run();
  assert.equal((await a()).data.user.phoneVerified,false);
});

test("政策出处、举报去重、撤回、下架和子回复同时不可见",async ()=>{
  const env=reviewerEnv(), reviewer=client(env,"operator"), a=client(env,"a"), b=client(env,"b"), guest=client(env);
  await enroll(reviewer,a);await enroll(reviewer,b);
  const fields={title:"实验大学推免安排",body:"请到官网核对本届通知。",type:"discussion",token:"post",
    resource:"recommendation",policy:{school:"实验大学",department:"工学院",cohort:"2027 届",source:"https://yz.chsi.com.cn/tm/"}};
  assert.equal((await a(endpoint,{...fields,policy:{...fields.policy,source:"/relative"}})).status,400);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201,JSON.stringify(created.data));
  await approve(reviewer,created.data.id);
  assert.equal((await reviewer(root+"/review/"+created.data.id,{verdict:"allow"})).status,409);
  assert.deepEqual((await guest()).data.posts.find(p=>p.id===created.data.id).policy,fields.policy);
  const post=endpoint+"/"+created.data.id;
  const answer=await b(post+"/replies",{body:"补充公开原文链接。",token:"answer"});
  await approve(reviewer,answer.data.id);
  const child=await a(post+"/replies",{body:"已读，谢谢。",token:"child",parent:answer.data.id});
  await approve(reviewer,child.data.id);
  const pending=await a(post+"/replies",{body:"待审的追问。",token:"pending",parent:child.data.id});
  assert.equal(pending.data.decision,"review");
  assert.equal((await a(post+"/report",{reason:"policy",replyId:answer.data.id})).status,200);
  assert.equal((await a(post+"/report",{reason:"policy",replyId:answer.data.id})).status,200);
  assert.equal((await a(post+"/hide",{reason:"经核对需下架。",replyId:answer.data.id})).status,403);
  assert.equal((await a(post+"/withdraw",{replyId:answer.data.id})).status,409);
  assert.equal((await reviewer(root+"/review")).data.reports.length,1);
  assert.equal((await reviewer(post+"/hide",{reason:"经核对需下架。",replyId:answer.data.id})).status,200);
  assert.deepEqual((await guest()).data.posts.find(p=>p.id===created.data.id).replies,[]);
  assert.equal((await reviewer(root+"/review/"+pending.data.id,{verdict:"allow"})).status,409);
  assert.equal((await a()).data.notices.find(n=>n.id===pending.data.id).decision,"closed");
  assert.equal((await reviewer(root+"/review")).data.reports.length,0);
  assert.equal((await a(post+"/withdraw",{})).status,200);
  assert.ok(!(await guest()).data.posts.some(p=>p.id===created.data.id));
  assert.equal((await b(post+"/replies",{body:"已撤回。",token:"missing"})).status,404);
  const audit=await env.DB.prepare("SELECT action FROM moderation_events WHERE target=? ORDER BY rowid").bind(created.data.id).all();
  assert.deepEqual(audit.results.map(r=>r.action),["allow","withdrawn"]);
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
