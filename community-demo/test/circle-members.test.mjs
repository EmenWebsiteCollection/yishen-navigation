// #226 圈子成员隔离与版主范围权限。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { createObjectStore } from "../dev/object-store.mjs";
import { api } from "../server/api.js";

const root="/api/community";
const posts=root+"/posts";
const circles=root+"/circles";

function client(env,name) {
  return async (path=root,body)=>{
    const headers=new Headers({Origin:"https://community.test"});
    if (name) {
      headers.set("oai-authenticated-user-id",name);
      headers.set("oai-authenticated-user-email",name+"@example.test");
    }
    if (body !== undefined) headers.set("Content-Type","application/json");
    const r=await api(new Request("https://community.test"+path,{method:body ? "POST":"GET",headers,
      body:body === undefined ? undefined : JSON.stringify(body)}),env);
    const type=r.headers.get("Content-Type") ?? "";
    return {status:r.status,data:type.includes("json") ? await r.json() : null};
  };
}

async function enroll(reviewer, member) {
  const {user}=(await member()).data;
  const issued=await reviewer(root+"/invite",{account:user.id});
  assert.equal(issued.status,200,JSON.stringify(issued.data));
  assert.equal((await member(root+"/verify",{code:issued.data.code})).status,200);
  return (await member()).data.user.profile.id;
}

async function setup() {
  const env={DB:database(),ATTACHMENTS:createObjectStore(),COMMUNITY_REVIEWERS:"operator@example.test"};
  const reviewer=client(env,"operator");
  const people={};
  for (const name of ["owner","mod","member","outsider","other"]) {
    people[name]=client(env,name);
    people[name].profile=await enroll(reviewer,people[name]);
  }
  return {env,reviewer,...people};
}

const question=(token,circle)=>({title:"圈内讨论 "+token,body:"大家一起交流组会记录。",type:"question",token,circle});

test("私密圈只对成员可见：列表、帖子、单帖、回复、收藏、举报和附件都按成员过滤",async ()=>{
  const {env,owner,member,outsider}=await setup();
  const created=await owner(circles,{name:"课题组内部",description:"组内交流。",visibility:"private"});
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.equal(created.data.role,"owner");
  assert.equal(created.data.visibility,"private");
  const circle=created.data.id;

  // 非成员看不到私密圈，也不能自行加入或往里发帖。
  assert.ok(!(await outsider()).data.circles.some(item=>item.id===circle));
  assert.equal((await outsider(circles+"/"+circle+"/join",{})).status,404);
  assert.equal((await outsider(posts,question("sneak",circle))).status,400);

  // 圈主拉人后，成员能看到圈子并发帖。
  assert.equal((await owner(circles+"/"+circle+"/manage",{action:"add",profile:member.profile})).data.role,"member");
  const listed=(await member()).data.circles.find(item=>item.id===circle);
  assert.equal(listed.role,"member");
  const post=await member(posts,question("inside",circle));
  assert.equal(post.status,201,JSON.stringify(post.data));
  const id=post.data.id;
  assert.ok((await owner()).data.posts.some(item=>item.id===id));

  // 非成员：快照、分页、单帖直达、回复、收藏、举报、附件一律当作不存在。
  assert.ok(!(await outsider()).data.posts.some(item=>item.id===id));
  assert.ok(!(await outsider(posts+"?limit=200")).data.posts.some(item=>item.id===id));
  assert.equal((await outsider(posts+"/"+id)).status,404);
  assert.equal((await outsider(posts+"/"+id+"/replies",{body:"路过看看。",token:"r"})).status,404);
  assert.equal((await outsider(posts+"/"+id+"/save",{saved:true})).status,404);
  assert.equal((await outsider(posts+"/"+id+"/report",{reason:"spam"})).status,404);
  assert.equal((await outsider(posts+"/"+id+"/attachment")).status,404);
  assert.equal((await outsider(circles+"/"+circle+"/members")).status,404);

  // 成员之间正常互回。
  assert.equal((await owner(posts+"/"+id+"/replies",{body:"收到，周五组会讨论。",token:"r1"})).status,201);
  assert.equal((await member(posts+"/"+id)).data.post.replies.length,1);
  const roster=(await owner(circles+"/"+circle+"/members")).data.members;
  assert.deepEqual(roster.map(item=>item.role),["owner","member"]);

  // 被移出后立即失去访问，之前的收藏也不再列出。
  assert.equal((await member(posts+"/"+id+"/save",{saved:true})).status,200);
  assert.equal((await owner(circles+"/"+circle+"/manage",{action:"remove",profile:member.profile})).status,200);
  const after=(await member()).data;
  assert.ok(!after.circles.some(item=>item.id===circle));
  assert.ok(!after.posts.some(item=>item.id===id));
  assert.ok(!after.saved.includes(id));
  assert.equal((await member(posts+"/"+id)).status,404);
  assert.equal((await member(posts+"/"+id+"/replies",{body:"还能回吗？",token:"r2"})).status,404);
  assert.equal((await member(posts,question("again",circle))).status,400);

  // 角色变动可追踪。
  const events=(await env.DB.prepare("SELECT action FROM moderation_events WHERE target LIKE ? ORDER BY date,id")
    .bind(circle+":%").all()).results.map(item=>item.action);
  assert.deepEqual(events.sort(),["circle_member_added","circle_member_removed"]);
});

test("公开圈保持原有行为：所有试点成员可读可发，加入和退出只影响成员名单",async ()=>{
  const {owner,member,outsider}=await setup();
  const created=await owner(circles,{name:"公开读书会",description:"欢迎旁听。"});
  assert.equal(created.status,201);
  assert.equal(created.data.visibility,"public");
  const circle=created.data.id;
  const post=await outsider(posts,question("open",circle));
  assert.equal(post.status,201,JSON.stringify(post.data));
  assert.ok((await member()).data.posts.some(item=>item.id===post.data.id));
  // 预设圈子和未归圈帖子照常可见。
  assert.deepEqual((await member()).data.circles.filter(item=>!item.id.startsWith("c-")).map(item=>item.id),["ai","research"]);
  assert.equal((await member(posts,question("preset","ai"))).status,201);

  assert.equal((await member(circles+"/"+circle+"/join",{})).data.role,"member");
  assert.equal((await member(circles+"/"+circle+"/join",{})).data.role,"member");
  assert.equal((await member()).data.circles.find(item=>item.id===circle).role,"member");
  assert.equal((await member(circles+"/"+circle+"/leave",{})).data.role,null);
  assert.equal((await owner(circles+"/"+circle+"/leave",{})).status,409);
  assert.ok((await member()).data.posts.some(item=>item.id===post.data.id));
});

test("圈主和版主只能处置本圈内容，跨圈和未归圈的操作被拒绝",async ()=>{
  const {reviewer,owner,mod,member,other}=await setup();
  const mine=(await owner(circles,{name:"算法小组",description:"刷题。"})).data.id;
  const theirs=(await other(circles,{name:"摄影小组",description:"拍照。"})).data.id;
  assert.equal((await mod(circles+"/"+mine+"/join",{})).status,200);

  // 只有圈主能任免版主；普通成员和其他圈的圈主不能管理。
  assert.equal((await member(circles+"/"+mine+"/manage",{action:"role",profile:mod.profile,role:"moderator"})).status,403);
  assert.equal((await other(circles+"/"+mine+"/manage",{action:"role",profile:mod.profile,role:"moderator"})).status,403);
  assert.equal((await owner(circles+"/"+mine+"/manage",{action:"role",profile:mod.profile,role:"moderator"})).data.role,"moderator");

  const inside=(await member(posts,question("inside",mine))).data.id;
  const outside=(await member(posts,question("outside",theirs))).data.id;
  const loose=(await member(posts,question("loose",undefined))).data.id;

  // 跨圈、未归圈：版主和圈主都没有版务权限。
  for (const id of [outside,loose]) {
    assert.equal((await mod(posts+"/"+id+"/hide",{reason:"越权尝试。"})).status,403);
    assert.equal((await owner(posts+"/"+id+"/lock",{locked:true})).status,403);
  }
  // 本圈：版主可以关闭回复和下架；作者不能重开版务关闭的帖子。
  assert.deepEqual((await mod(posts+"/"+inside+"/lock",{locked:true})).data,{locked:"reviewer"});
  assert.equal((await member(posts+"/"+inside+"/lock",{locked:false})).status,403);
  assert.deepEqual((await owner(posts+"/"+inside+"/lock",{locked:false})).data,{locked:null});
  const reply=(await member(posts+"/"+inside+"/replies",{body:"补充一道题。",token:"r"})).data.id;
  assert.equal((await mod(posts+"/"+inside+"/hide",{reason:"与主题无关。",replyId:reply})).status,200);
  assert.equal((await mod(posts+"/"+inside+"/hide",{reason:"与主题无关。"})).status,200);
  assert.equal((await member(posts+"/"+inside)).status,404);

  // 版主卸任后立即失去本圈版务权限；全站审核员不受圈子范围限制。
  const second=(await member(posts,question("second",mine))).data.id;
  assert.equal((await owner(circles+"/"+mine+"/manage",{action:"role",profile:mod.profile,role:"member"})).data.role,"member");
  assert.equal((await mod(posts+"/"+second+"/hide",{reason:"卸任后尝试。"})).status,403);
  assert.equal((await reviewer(posts+"/"+outside+"/hide",{reason:"全站审核下架。"})).status,200);

  // 版主只能移出普通成员，不能移出圈主或其他版主。
  assert.equal((await owner(circles+"/"+mine+"/manage",{action:"role",profile:mod.profile,role:"moderator"})).status,200);
  assert.equal((await member(circles+"/"+mine+"/join",{})).status,200);
  assert.equal((await mod(circles+"/"+mine+"/manage",{action:"remove",profile:owner.profile})).status,403);
  assert.equal((await mod(circles+"/"+mine+"/manage",{action:"visibility",visibility:"private"})).status,403);
  assert.equal((await mod(circles+"/"+mine+"/manage",{action:"remove",profile:member.profile})).data.role,null);
});

test("公开圈改为私密后，非成员立即读不到原有帖子",async ()=>{
  const {owner,member,outsider}=await setup();
  const circle=(await owner(circles,{name:"竞赛备赛",description:"准备比赛。"})).data.id;
  assert.equal((await member(circles+"/"+circle+"/join",{})).status,200);
  const id=(await outsider(posts,question("before",circle))).data.id;
  assert.equal((await owner(circles+"/"+circle+"/manage",{action:"visibility",visibility:"private"})).data.visibility,"private");
  assert.equal((await outsider(posts+"/"+id)).status,404);
  assert.equal((await member(posts+"/"+id)).status,200);
  assert.equal((await owner(circles+"/"+circle+"/manage",{action:"visibility",visibility:"public"})).status,200);
  assert.equal((await outsider(posts+"/"+id)).status,200);
});
