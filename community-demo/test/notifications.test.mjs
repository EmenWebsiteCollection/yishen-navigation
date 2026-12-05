import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalDatabase as database } from "../dev/local-db.mjs";
import { api } from "../server/api.js";

const root = "/api/community";
const posts = root + "/posts";

function client(env, name) {
  return async (path = root, body) => {
    const headers = new Headers({Origin:"https://community.test"});
    if (name) {
      headers.set("oai-authenticated-user-id",name);
      headers.set("oai-authenticated-user-email",name+"@example.test");
    }
    if (body !== undefined) headers.set("Content-Type","application/json");
    const response = await api(new Request("https://community.test"+path,{method:body ? "POST" : "GET",headers,
      body:body === undefined ? undefined : JSON.stringify(body)}),env);
    return {status:response.status,data:await response.json()};
  };
}

async function setup() {
  const env = {DB:database(),COMMUNITY_REVIEWERS:"operator@example.test"};
  const reviewer = client(env,"operator"), asker = client(env,"asker"), helper = client(env,"helper"), third = client(env,"third");
  for (const [name,member] of Object.entries({asker,helper,third})) {
    const {user} = (await member()).data;
    const issued = await reviewer(root+"/invite",{account:user.id});
    assert.equal((await member(root+"/verify",{code:issued.data.code})).status,200);
    assert.equal((await member(root+"/profile",{name,handle:name})).status,200);
  }
  return {env,reviewer,asker,helper,third,outsider:client(env,"outsider"),guest:client(env)};
}

const inbox = async member => {
  const result = await member(root+"/inbox");
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data;
};
const summary = data => data.items.map(item => [item.kind,item.text,item.read]);
async function publish(member, path, body) {
  const result = await member(path,body);
  assert.equal(result.status,201,JSON.stringify(result.data));
  return result.data;
}

test("#303 两位成员互相回答、追问和采纳，各自收到通知并能回到对应回复", async () => {
  const {asker,helper,third,guest,outsider} = await setup();
  const question = (await publish(asker,posts,{type:"question",title:"推免材料怎么准备",body:"想问问材料清单。",token:"n-q"})).id;
  assert.deepEqual((await inbox(asker)).items,[]);
  assert.equal((await asker()).data.unreadNotifications,0);

  const answer = (await publish(helper,posts+"/"+question+"/replies",{body:"先整理成绩单和获奖证明。",token:"n-a"})).id;
  let mine = await inbox(asker);
  assert.equal(mine.unread,1);
  assert.deepEqual(summary(mine),[["reply","helper 回答了你的帖子",false]]);
  assert.equal(mine.items[0].post,question);
  assert.equal(mine.items[0].anchor,"reply-"+answer);
  assert.equal(mine.items[0].title,"推免材料怎么准备");
  assert.equal((await asker()).data.unreadNotifications,1);

  // 追问通知回答作者；再回复追问时通知追问的人。
  const followup = (await publish(asker,posts+"/"+question+"/replies",{body:"成绩单需要盖章吗？",parent:answer,token:"n-f"})).id;
  const theirs = await inbox(helper);
  assert.deepEqual(summary(theirs),[["followup","asker 追问了你的回答",false]]);
  assert.equal(theirs.items[0].anchor,"reply-"+followup);
  await publish(helper,posts+"/"+question+"/replies",{body:"需要教务处盖章。",parent:followup,token:"n-f2"});
  assert.deepEqual(summary(await inbox(asker))[0],["followup","helper 回复了你的追问",false]);

  // 采纳通知回答作者，重复采纳只留一条。
  for (let i = 0; i < 2; i++) assert.equal((await asker(posts+"/"+question+"/accept",{replyId:answer})).status,200);
  const accepted = (await inbox(helper)).items.filter(item => item.kind === "accepted");
  assert.deepEqual(accepted.map(item => [item.text,item.anchor]),[["asker 采纳了你的回答","reply-"+answer]]);

  // 取消采纳后，采纳通知不再显示。
  assert.equal((await asker(posts+"/"+question+"/accept",{replyId:""})).status,200);
  assert.deepEqual((await inbox(helper)).items.map(item => item.kind),["followup"]);
  assert.equal((await asker(posts+"/"+question+"/accept",{replyId:answer})).status,200);
  assert.deepEqual((await inbox(helper)).items.map(item => item.kind),["accepted","followup"]);

  // 第三人不会收到别人的通知；未登录和未加入的账号读不到通知。
  assert.deepEqual((await inbox(third)).items,[]);
  assert.equal((await guest(root+"/inbox")).status,401);
  assert.equal((await outsider(root+"/inbox")).status,403);
});

test("#303 回复自己、复核中、已撤回和重复提交都不产生多余通知", async () => {
  const {reviewer,asker,helper,third} = await setup();
  const question = (await publish(asker,posts,{type:"question",title:"选课冲突",body:"两门课时间重叠怎么办？",token:"s-q"})).id;
  await publish(asker,posts+"/"+question+"/replies",{body:"补充：都是必修。",token:"s-self"});
  assert.deepEqual((await inbox(asker)).items,[]);

  // 同一 token 重试只写入一条回复，也只通知一次。
  const first = await publish(helper,posts+"/"+question+"/replies",{body:"可以找教务申请调课。",token:"s-dup"});
  const again = await publish(helper,posts+"/"+question+"/replies",{body:"可以找教务申请调课。",token:"s-dup"});
  assert.equal(again.id,first.id);
  assert.equal((await inbox(asker)).items.length,1);

  // 复核中的回复不通知，复核通过后才通知。
  const held = await publish(helper,posts+"/"+question+"/replies",{body:"网传考试取消。",token:"s-held"});
  assert.equal(held.decision,"review");
  let items = (await inbox(asker)).items;
  assert.equal(items.length,1);
  assert.deepEqual(items[0].ids.length,1);
  assert.equal((await reviewer(root+"/review/"+held.id,{verdict:"allow"})).status,200);
  items = (await inbox(asker)).items;
  // 同一帖子的两条未读回答合并成一条。
  assert.equal(items.length,1);
  assert.equal(items[0].ids.length,2);
  assert.equal(items[0].anchor,"reply-"+first.id);
  assert.equal(items[0].text,"helper 回答了你的帖子（2 条新回答）");
  assert.equal((await inbox(asker)).unread,1);
  // 不同的人回答时显示人数。
  await publish(third,posts+"/"+question+"/replies",{body:"也可以选下学期再修。",token:"s-third"});
  assert.equal((await inbox(asker)).items[0].text,"third 等 2 人回答了你的帖子");

  // 撤回后，对应通知不再显示。
  assert.equal((await helper(posts+"/"+question+"/withdraw",{replyId:first.id})).status,200);
  items = (await inbox(asker)).items;
  assert.equal(items[0].ids.length,2);
  assert.equal(items[0].anchor,"reply-"+held.id);
});

test("#303 无权查看帖子时不返回通知，也不泄露标题和正文", async () => {
  const {reviewer,asker,helper} = await setup();
  const question = (await publish(asker,posts,{type:"question",title:"机密标题",body:"正文内容。",token:"v-q"})).id;
  const answer = (await publish(helper,posts+"/"+question+"/replies",{body:"回答正文。",token:"v-a"})).id;
  assert.equal((await asker(posts+"/"+question+"/accept",{replyId:answer})).status,200);
  assert.equal((await inbox(helper)).items.length,1);

  // 帖子下架后，回答作者看不到采纳通知；帖子作者收到下架通知和理由。
  assert.equal((await reviewer(posts+"/"+question+"/hide",{reason:"含有个人信息"})).status,200);
  const hidden = await inbox(helper);
  assert.deepEqual(hidden.items,[]);
  assert.equal(hidden.unread,0);
  assert.ok(!JSON.stringify(hidden).includes("机密标题"));
  const own = (await inbox(asker)).items;
  assert.deepEqual(own.map(item => [item.kind,item.text,item.reason,item.title]),
    [["hidden","你的帖子已被版务下架","含有个人信息","机密标题"]]);
  // 帖子作者也看不到下架帖子里别人的回答通知。
  assert.ok(!own.some(item => item.kind === "reply"));

  // 恢复后通知作者，原来的通知重新可见。
  assert.equal((await reviewer(posts+"/"+question+"/restore",{reason:"已核实无误"})).status,200);
  assert.deepEqual((await inbox(asker)).items.map(item => item.kind).sort(),["hidden","reply","restored"]);
  assert.deepEqual((await inbox(helper)).items.map(item => item.kind),["accepted"]);
});

test("#303 版务下架回复、关闭回复通知内容作者；已读状态与「回复我的」共用", async () => {
  const {reviewer,asker,helper} = await setup();
  const question = (await publish(asker,posts,{type:"discussion",title:"宿舍作息",body:"大家几点睡？",token:"m-q"})).id;
  const reply = (await publish(helper,posts+"/"+question+"/replies",{body:"一般十二点。",token:"m-r"})).id;

  const incoming = (await asker(root+"/feed/replies")).data.items;
  assert.deepEqual(incoming.map(item => [item.id,item.unread]),[[reply,true]]);
  assert.equal((await asker(root+"/inbox/read",{replies:[reply]})).data.unread,0);
  assert.deepEqual((await asker(root+"/feed/replies")).data.items.map(item => item.unread),[false]);
  assert.deepEqual(summary(await inbox(asker)),[["reply","helper 回答了你的帖子",true]]);

  assert.equal((await reviewer(posts+"/"+question+"/hide",{replyId:reply,reason:"偏离主题"})).status,200);
  // 重复下架不会重复通知。
  assert.equal((await reviewer(posts+"/"+question+"/hide",{replyId:reply,reason:"偏离主题"})).status,409);
  assert.equal((await reviewer(posts+"/"+question+"/lock",{locked:true})).status,200);
  assert.equal((await reviewer(posts+"/"+question+"/lock",{locked:true})).status,200);
  const theirs = await inbox(helper);
  assert.deepEqual(theirs.items.map(item => [item.kind,item.text,item.reason,item.anchor]),
    [["hidden","你的回复已被版务下架","偏离主题","reply-"+reply]]);
  const own = await inbox(asker);
  assert.deepEqual(own.items.map(item => [item.kind,item.text]),[["locked","你的帖子已被版务关闭回复"]]);
  assert.equal(own.unread,1);

  // 只能标记本人的通知；全部已读后未读数归零。
  assert.equal((await helper(root+"/inbox/read",{ids:[own.items[0].id]})).data.unread,1);
  assert.equal((await inbox(asker)).unread,1);
  assert.equal((await asker(root+"/inbox/read",{ids:"bad"})).status,400);
  assert.equal((await asker(root+"/inbox/read",{all:true})).data.unread,0);
  assert.equal((await asker()).data.unreadNotifications,0);

  // 作者自己关闭回复不产生通知。
  assert.equal((await reviewer(posts+"/"+question+"/lock",{locked:false})).status,200);
  assert.equal((await asker(posts+"/"+question+"/lock",{locked:true})).status,200);
  assert.equal((await inbox(asker)).items.length,1);
});
