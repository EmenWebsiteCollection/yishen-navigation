import assert from "node:assert/strict";
import {test} from "node:test";
import {createLocalDatabase} from "../dev/local-db.mjs";
import {api} from "../server/api.js";

const origin = "https://community.test";
const community = "/api/community";
const root = community+"/identity";
const group = "依门测试群";
const screenshot = new File([Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/B8AAwMCAO+jXMwAAAAASUVORK5CYII=","base64",
)],"group.png",{type:"image/png"});

function setup() {
  const env = {DB:createLocalDatabase(),YIMEN_PREVIEW_ACCOUNTS:"1",COMMUNITY_ACCOUNT_NUMBERS_ENABLED:"1",
    COMMUNITY_IDENTITY_GROUPS:group,COMMUNITY_REVIEWERS:"reviewer@example.test,second@example.test"};
  function client(name) {
    return (path = root, body, overrides = {}) => {
      const headers = new Headers({Origin:origin,...overrides});
      if (name) {
        headers.set("oai-authenticated-user-id",name);
        headers.set("oai-authenticated-user-email",name+"@example.test");
      }
      const multipart = body instanceof FormData;
      if (body && !multipart) headers.set("Content-Type","application/json");
      return api(new Request(origin+path,{headers,method:body ? "POST" : "GET",
        body:multipart || !body ? body : JSON.stringify(body)}),env);
    };
  }
  return {env,member:client("applicant"),other:client("other"),reviewer:client("reviewer"),second:client("second"),guest:client()};
}

function materials({revision,groupName = group,file = screenshot} = {}) {
  const form = new FormData();
  form.set("groupName",groupName);
  form.set("groupNickname","群内同名成员");
  form.set("evidence",file);
  if (revision) form.set("revision",revision);
  return form;
}
const read = async (promise, status = 200) => {
  const response = await promise, data = await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
};

test("截图私有、同名申请按账号分离，补交后只有最新版本可以审核",async () => {
  const {env,member,other,reviewer,guest} = setup();
  await read(guest(root,materials()),401);
  await read(member(root,materials(),{Origin:"https://different.test"}),403);
  await read(member(root,materials({groupName:"其他群"})),400);
  await read(member(root,materials({file:new File(["not an image"],"group.png") })),415);
  const empty = materials();
  empty.delete("evidence");
  await read(member(root,empty),400);
  const {application} = await read(member(root,materials()));
  assert.equal(application.status,"pending");
  assert.match(application.joinCode,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const again = await read(member(root,materials()));
  assert.equal(again.application.revision,application.revision);
  const otherApp = (await read(other(root,materials()))).application;
  assert.notEqual(otherApp.uid,application.uid);
  assert.equal(otherApp.groupNickname,application.groupNickname);
  await read(other(root+"/lookup",{account:application.joinCode}),403);
  assert.equal((await read(reviewer(root+"/lookup",{account:application.joinCode.toLowerCase()}))).application.id,application.id);
  const path = root+"/applications/"+application.id;
  const imgPath = path+"/evidence/0";
  await read(other(root+"/queue"),403);
  await read(other(imgPath),404);
  await read(guest(imgPath),401);
  for (const client of [member,reviewer]) {
    const image = await client(imgPath);
    assert.equal(image.headers.get("Cache-Control"),"private, no-store");
    assert.equal(image.headers.get("Content-Type"),"image/png");
    assert.deepEqual(await image.arrayBuffer(),await screenshot.arrayBuffer());
  }
  const decision = await read(reviewer(path,{action:"changes",note:"请补交包含群名的截图。",revision:application.revision}));
  assert.equal(decision.application.status,"changes");
  await read(member(root,materials({revision:application.revision})),409);
  const fresh = (await read(member(root,materials({revision:decision.application.revision})))).application;
  await read(reviewer(path,{action:"approve",revision:application.revision}),409);
  await read(reviewer(path,{action:"approve",revision:fresh.revision}));
  await read(reviewer(imgPath),404);
  const row = await env.DB.prepare("SELECT evidence,status FROM identity_applications WHERE id=?").bind(application.id).first();
  assert.equal(row.evidence,null);
  assert.equal(row.status,"approved");
});

test("重复审批和续领复用一份账号绑定邀请，停用后不会恢复资格",async () => {
  const {env,member,other,reviewer,second} = setup();
  const {application} = await read(member(root,materials()));
  const path = root+"/applications/"+application.id;
  const approve = {action:"approve",revision:application.revision};
  await Promise.all([read(reviewer(path,approve)),read(second(path,approve))]);
  const audit = await env.DB.prepare("SELECT action FROM moderation_events WHERE target=?").bind(application.id).all();
  assert.deepEqual(audit.results.map(row=>row.action).sort(),["identity_approved","identity_invite_offered"]);
  const id = (await read(member(community))).user.id;
  const invitation = root+"/invitations/"+application.id;
  const status = await read(member());
  assert.equal(status.application.invite,"available");
  await read(other(invitation+"/accept",{}),409);
  await read(second(community+"/invite",{account:application.joinCode}),409);
  env.DB.prepare("UPDATE pilot_members SET code_expires=1 WHERE owner=?").bind(id).run();
  await read(member(invitation+"/accept",{}),409);
  const refreshed=await read(member(invitation+"/renew",{}));
  const retries = await read(member(invitation+"/renew",{}));
  assert.equal(refreshed.application.expiresAt,retries.application.expiresAt);
  await Promise.all([read(member(invitation+"/accept",{})),read(member(invitation+"/accept",{}))]);
  assert.equal((await read(member(community))).user.admitted,true);
  await read(reviewer(community+"/invite",{account:application.joinCode,action:"suspend"}));
  await read(member(invitation+"/renew",{}),409);
  await read(member(invitation+"/accept",{}),409);
  assert.equal((await read(member(community))).user.admitted,false);
});

test("站内通知只返回当前账号的申请结果和授权审核员的待办",async ()=>{
  const {env,member,other,reviewer,guest}=setup();
  const inbox=community+"/notifications";
  await read(guest(inbox),401);
  assert.deepEqual(await read(member(inbox)),{notices:[],pending:[]});
  const {application}=await read(member(root,materials()));
  const path=root+"/applications/"+application.id;
  assert.deepEqual(await read(other(inbox)),{notices:[],pending:[]});
  const pending=(await read(reviewer(inbox))).pending;
  assert.equal(pending.length,1);
  assert.equal(pending[0].path,"/review?identity="+application.id);
  assert.ok(!JSON.stringify(pending).includes(application.joinCode));
  await read(other(path),403);
  const changes=await read(reviewer(path,{action:"changes",note:"请保留完整群名。",revision:application.revision}));
  assert.deepEqual((await read(reviewer(inbox))).pending,[]);
  const updated=(await read(member(inbox))).notices;
  assert.deepEqual(updated.map(item=>[item.path,item.action]),[["/join","查看补交要求"]]);
  assert.deepEqual(await read(other(inbox)),{notices:[],pending:[]});
  const fresh=(await read(member(root,materials({revision:changes.application.revision})))).application;
  assert.deepEqual((await read(member(inbox))).notices,[]);
  const approve={action:"approve",revision:fresh.revision};
  await read(reviewer(path,approve));
  await read(reviewer(path,approve));
  assert.deepEqual((await read(member(inbox))).notices.map(item=>item.action),["查看站内邀请"]);
  delete env.COMMUNITY_IDENTITY_GROUPS;
  await read(member(inbox),404);
});

test("审核员重发同一份站内邀请，撤销记录可追踪且不能恢复",async ()=>{
  const {env,member,other,reviewer,second} = setup();
  const {application} = await read(member(root,materials()));
  const path=root+"/applications/"+application.id;
  const approved=await read(reviewer(path,{action:"approve",revision:application.revision}));
  const {revision}=approved.application;
  const retry={action:"retry-invite",revision};
  assert.equal(approved.delivery.channel,"inbox");
  assert.equal(approved.delivery.status,"available");
  await read(other(path),403);
  await read(other(path,retry),403);
  const persisted=await read(reviewer(path,retry));
  assert.equal(persisted.delivery.expiresAt,approved.delivery.expiresAt);
  assert.equal(persisted.delivery.history.length,1);
  const memberId=(await read(member(community))).user.id;
  env.DB.prepare("UPDATE pilot_members SET code_expires=1 WHERE owner=?").bind(memberId).run();
  assert.equal((await read(reviewer(path))).delivery.status,"expired");
  await read(reviewer(path,{...retry,revision:application.revision}),409);
  const [resent,repeated]=await Promise.all([read(reviewer(path,retry)),read(second(path,retry))]);
  assert.equal(resent.application.id,application.id);
  assert.equal(resent.delivery.expiresAt,repeated.delivery.expiresAt);
  assert.deepEqual(resent.delivery.history.map(item=>item.action).sort(),["identity_invite_offered","identity_invite_renewed"]);
  await read(reviewer(path,{action:"revoke",revision,note:"测试撤销"}));
  const revoked=await read(reviewer(path));
  assert.equal(revoked.delivery.status,"revoked");
  assert.ok(revoked.delivery.history.some(item=>item.action==="identity_revoked"));
  await read(reviewer(path,retry),409);
  await read(member(root+"/invitations/"+application.id+"/accept",{}),409);
});

test("审批前生成的旧邀请仍能兑换，同一账号仅记录一次领取",async ()=>{
  const {member,reviewer}=setup();
  const {application}=await read(member(root,materials()));
  const {code}=await read(reviewer(community+"/invite",{account:application.joinCode}));
  const path=root+"/applications/"+application.id;
  await read(reviewer(path,{action:"approve",revision:application.revision}));
  await read(member(community+"/verify",{code}));
  await read(member(community+"/verify",{code}),422);
  const invitation=root+"/invitations/"+application.id+"/accept";
  await read(member(invitation,{}));
  const {delivery}=await read(reviewer(path));
  assert.equal(delivery.status,"used");
  assert.equal(delivery.history.filter(event=>event.action==="identity_invite_accepted").length,1);
});

test("接受邀请后「已通过」通知消失，未通过和撤销各有站内通知",async ()=>{
  const {env,member,reviewer}=setup();
  const inbox=community+"/notifications";
  const notices=async () => (await read(member(inbox))).notices;
  const shape=list => list.map(item=>[item.kind,item.path,item.action]);
  const {application}=await read(member(root,materials()));
  const path=root+"/applications/"+application.id;
  const rejected=await read(reviewer(path,{action:"reject",note:"群名与截图不一致。",revision:application.revision}));
  assert.deepEqual(shape(await notices()),[["rejected","/join","查看未通过说明"]]);
  const text=JSON.stringify(await notices());
  assert.ok(!text.includes(application.joinCode));
  assert.ok(!text.includes(application.uid));
  const fresh=(await read(member(root,materials({revision:rejected.application.revision})))).application;
  const approved=await read(reviewer(path,{action:"approve",revision:fresh.revision}));
  assert.deepEqual(shape(await notices()),[["approved","/join","查看站内邀请"]]);
  await read(member(root+"/invitations/"+application.id+"/accept",{}));
  assert.equal((await read(member(community))).user.admitted,true);
  assert.deepEqual(await notices(),[]);
  const revoked=await read(reviewer(path,{action:"revoke",revision:approved.application.revision,note:"入会后复核撤销。"}));
  assert.equal(revoked.application.status,"revoked");
  assert.deepEqual(shape(await notices()),[["revoked","/join","查看撤销说明"]]);
  delete env.COMMUNITY_IDENTITY_GROUPS;
  await read(member(inbox),404);
});
