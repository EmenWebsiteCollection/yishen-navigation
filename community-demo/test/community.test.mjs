import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";
import { moderate } from "../server/moderate.js";
import { orderPosts, replyCount } from "../ui/feedSort.js";

function client(env,name) {
  return async (path="/api/community",body)=>{
    const headers=new Headers({"Origin":"https://community.test"});
    if (name) {
      headers.set("oai-authenticated-user-id",name);
      headers.set("oai-authenticated-user-email",name+"@example.test");
    }
    if (body) headers.set("Content-Type","application/json");
    const r=await api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,
      body:body ? JSON.stringify(body) : undefined}),env);
    return {status:r.status,data:await r.json()};
  };
}

test("匿名阅读、两位登录者发帖互回、重试、采纳、收藏和审核隔离",async ()=>{
  const env={DB:database(),COMMUNITY_REVIEWERS:"operator@example.test"};
  const guest=client(env), a=client(env,"student_a"), b=client(env,"student_b"), reviewer=client(env,"operator");
  const endpoint="/api/community/posts";
  const fields={type:"question",title:"课程作业安排",body:"大家更习惯哪一种作业？",token:"test-post"};
  const sample=await guest();
  assert.equal(sample.data.authMode,"sites");assert.equal(sample.data.user,null);assert.equal(sample.data.posts.length,8);
  assert.equal((await guest(endpoint,fields)).status,401);
  assert.equal((await a(endpoint,{...fields,type:"letter"})).status,403);
  assert.equal((await a("/api/community/role",{role:"dev"})).status,404);
  const created=await a(endpoint,fields);
  assert.equal(created.status,201);
  assert.equal((await a(endpoint,fields)).data.id,created.data.id);
  const post=endpoint+"/"+created.data.id;
  const answer=await b(post+"/replies",{body:"我喜欢每周反馈。",token:"answer"});
  const reply=await a(post+"/replies",{body:"谢谢，多久答疑一次？",token:"follow",parent:answer.data.id});
  assert.equal(reply.status,201);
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
  assert.equal((await a()).data.notices[0].id,queued.data.id);assert.deepEqual((await b()).data.notices,[]);
  assert.ok(!JSON.stringify((await guest()).data).includes("收钱给分"));
  assert.equal((await b("/api/community/review")).status,403);
  assert.equal((await reviewer("/api/community/review")).data[0].id,queued.data.id);
  assert.equal((await reviewer("/api/community/review/"+queued.data.id,{verdict:"allow"})).status,200);
  assert.ok(JSON.stringify((await guest()).data).includes("收钱给分"));
});

test("正常差评、求助、隐私和违规招揽分别处理",()=>{
  assert.equal(moderate("王老师几次作业到期末才批。").decision,"allow");
  assert.equal(moderate("有人发‘刷单返利，加我微信’，我应该向谁举报？").decision,"allow");
  assert.equal(moderate("室友的私人电话是１３９００００００００").decision,"revise");
  assert.equal(moderate("林老师收钱给分。").decision,"review");
});

test("官方发布按平台身份分别授权，前端提交的角色或邮箱不授予权限",async ()=>{
  const env={DB:database(),COMMUNITY_MENTORS:"mentor@example.test",COMMUNITY_DEVELOPERS:"dev@example.test"};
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
  const env={DB:database()}, a=client(env,"a"), b=client(env,"b"), c=client(env,"c"), guest=client(env);
  const target=await a("/api/community/posts",{title:"大一学习",body:"每周做几次实验？",type:"discussion",token:"thread"});
  const id=target.data.id, path="/api/community/posts/"+id+"/replies";
  const old=await b(path,{body:"周末一次。",token:"r1"});
  await b(path,{body:"本周例外。",token:"r2",parent:old.data.id});
  await a(path,{body:"谢谢。",token:"r3"});await c(path,{body:"林老师收钱给分。",token:"r4"});
  const read=async()=>(await guest()).data.posts.find(p=>p.id===id);
  assert.equal((await read()).recentParticipants,2);
  await env.DB.prepare("UPDATE replies SET date=? WHERE post=? AND decision='allow'")
    .bind(new Date(Date.now()-8*86400000).toISOString(),id).run();
  const post=await read();assert.equal(post.recentParticipants,0);assert.equal(post.lastActivityAt,post.publishedAt);
});
