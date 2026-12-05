import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createPostgresDatabase } from "../server/postgres-db.js";
import { identityMailSender } from "../server/identity-mail-delivery.mjs";
import { runIdentityMail, requeueIdentityMail, retryIdentityMail, setMailPreference, viewIdentityMail, viewMailPreference } from "../server/identity-mail-queue.js";
import { memberKey } from "../server/membership.js";

const applicant="00000000-0000-4000-8000-000000000001";
const reviewer="00000000-0000-4000-8000-000000000002";
const id="identity-fixture";
const env={COMMUNITY_IDENTITY_MAIL_ENABLED:"1",COMMUNITY_REVIEWERS_IDS:reviewer+","+reviewer,
  COMMUNITY_NOTIFICATION_URL:"https://forum.test/community",ALIYUN_ACCESS_KEY_ID:"fixture-key",
  ALIYUN_ACCESS_KEY_SECRET:"fixture-secret",EMAIL_FROM:"notice@forum.test"};

test("事务邮件使用经验证的当前地址，审批和重试复用同一记录",async context=>{
  const pg=await PGlite.create();
  context.after(()=>pg.close());
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,is_anonymous boolean);
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit integer);
    CREATE TABLE storage.objects(name text,bucket_id text);`);
  for (const migration of ["20261129000100_community_pilot.sql","20261203000100_community_identity.sql","20261204000200_community_identity_mail.sql","20261205000100_community_mail_preferences.sql"]) {
    await pg.exec(await readFile(new URL("../../supabase/migrations/"+migration,import.meta.url),"utf8"));
  }
  // 迁移幂等：重跑事务邮件迁移不应报错（建表/索引/函数/触发器/策略都带 IF NOT EXISTS 或 IF EXISTS）。
  await pg.exec(await readFile(new URL("../../supabase/migrations/20261204000200_community_identity_mail.sql",import.meta.url),"utf8"));
  await pg.exec(await readFile(new URL("../../supabase/migrations/20261205000100_community_mail_preferences.sql",import.meta.url),"utf8"));
  await pg.query("INSERT INTO auth.users VALUES ($1,'applicant@test.invalid',NULL,false),($2,'reviewer@test.invalid',now(),false)",[applicant,reviewer]);
  await pg.exec("SET ROLE authenticated");
  await assert.rejects(pg.query("SELECT * FROM yimen_community.identity_mail_deliveries"),{code:"42501"});
  await pg.exec("RESET ROLE; SET ROLE yimen_community_runtime");
  const db=createPostgresDatabase({begin:(level,run)=>pg.transaction(async transaction=>{
    await transaction.exec("SET TRANSACTION "+level);
    return run({async unsafe(query,bindings=[]){
      const {rows,affectedRows}=await transaction.query(query,bindings);
      return Object.assign(rows,{count:affectedRows});
    }});
  })});
  const owner=await memberKey(applicant,true), actor={id:await memberKey(reviewer,true),reviewer:true};
  const update=(status,revision)=>db.prepare("UPDATE identity_applications SET status=?,revision=? WHERE id=?")
    .bind(status,revision,id).run();
  await db.prepare(`INSERT INTO identity_applications(id,owner,group_name,group_nickname,status,revision,updated_at)
    VALUES(?,?,'测试群','测试成员','pending','initial','2026-12-04')`).bind(id,owner).run();
  await db.prepare(`INSERT INTO identity_applications(id,owner,group_name,group_nickname,status,revision,updated_at)
    VALUES('identity-second',?,'测试群','第二位测试成员','pending','second-initial','2026-12-04')`)
    .bind("c".repeat(64)).run();
  const outbound=[];
  let outcome="ok";
  const send=identityMailSender(env,async (url,request)=>{
    assert.match(url,/https:\/\/dm\.aliyuncs\.com\//);
    const fields=new URLSearchParams(request.body);
    outbound.push(fields);
    assert.ok(!fields.get("TextBody").includes("测试群"));
    if(outcome==="reject") return Response.json({Code:"LimitExceeded"},{status:429});
    if(outcome==="unclear") throw new TypeError("fixture timeout");
    return Response.json({RequestId:"fixture-request"});
  });
  assert.deepEqual(await runIdentityMail(db,{},send),{enabled:false,processed:0,failed:0,unknown:0});
  await assert.rejects(viewIdentityMail(db,{id:owner},id),{status:403});
  assert.equal((await viewIdentityMail(db,actor,id)).events[0].waiting,true);
  assert.equal((await runIdentityMail(db,env,send)).processed,2);
  assert.equal(outbound.length,1);
  assert.equal(outbound[0].get("ToAddress"),"reviewer@test.invalid");
  assert.match(outbound[0].get("TextBody"),/https:\/\/forum\.test\/community\/review\?identity=identity-fixture/);
  assert.match(outbound[0].get("TextBody"),/有 2 份身份申请待审核/);
  assert.equal((await runIdentityMail(db,env,send)).processed,0);
  await update("changes","ask");
  await runIdentityMail(db,env,send);
  assert.equal(outbound.length,1);
  assert.ok((await viewIdentityMail(db,actor,id)).items.some(item=>item.kind==="changes" && item.state==="skipped"));
  await pg.exec("RESET ROLE");
  await pg.query("UPDATE auth.users SET email_confirmed_at=now() WHERE id=$1",[applicant]);
  await pg.exec("SET ROLE yimen_community_runtime");
  await update("approved","accepted");
  outcome="reject";
  await runIdentityMail(db,env,send);
  const failed=(await viewIdentityMail(db,actor,id)).items.find(item=>item.kind==="approved");
  assert.equal(failed.retryable,true);
  assert.equal(failed.attempts,1);
  await retryIdentityMail(db,actor,id,{deliveryId:failed.id});
  await assert.rejects(retryIdentityMail(db,actor,id,{deliveryId:failed.id}),{status:409});
  await pg.exec("RESET ROLE");
  await pg.query("UPDATE auth.users SET email='updated@test.invalid',email_confirmed_at=now() WHERE id=$1",[applicant]);
  await pg.exec("SET ROLE yimen_community_runtime");
  outcome="ok";
  await runIdentityMail(db,env,send);
  const sent=(await viewIdentityMail(db,actor,id)).items.filter(item=>item.kind==="approved");
  assert.deepEqual(sent.map(item=>[item.id,item.state,item.attempts]),[[failed.id,"submitted",2]]);
  assert.equal(outbound.at(-1).get("ToAddress"),"updated@test.invalid");
  assert.match(outbound.at(-1).get("TextBody"),/https:\/\/forum\.test\/community\/join$/);
  await update("pending","table-reset");
  outcome="unclear";
  await runIdentityMail(db,env,send);
  const uncertain=(await viewIdentityMail(db,actor,id)).items.find(item=>item.state==="unknown");
  assert.equal(uncertain.retryable,false);
  await assert.rejects(retryIdentityMail(db,actor,id,{deliveryId:uncertain.id}),{status:409});
  assert.equal((await runIdentityMail(db,env,send)).processed,0);
  // 「结果不明」没有自动出口：普通重试拒绝 unknown，管理员「核对后重排」才把它放回队列。
  await assert.rejects(requeueIdentityMail(db,{id:owner},id,{deliveryId:uncertain.id}),{status:403});
  await assert.rejects(requeueIdentityMail(db,actor,id,{deliveryId:sent[0].id}),{status:409});
  assert.equal(uncertain.requeueable,true);
  const requeued=(await requeueIdentityMail(db,actor,id,{deliveryId:uncertain.id})).items
    .find(item=>item.id===uncertain.id);
  assert.deepEqual([requeued.state,requeued.attempts,requeued.requeueable],[ "queued",0,false]);
  outcome="ok";
  await runIdentityMail(db,env,send);
  const recovered=(await viewIdentityMail(db,actor,id)).items.find(item=>item.id===uncertain.id);
  assert.deepEqual([recovered.state,recovered.attempts],["submitted",1]);
  // 可选提醒开关：关闭后不再给审核员发「有申请待审核」提醒；补交/批准属于事务性邮件，照常发送。
  assert.deepEqual(await viewMailPreference(db,actor),{reminders:true});
  await assert.rejects(setMailPreference(db,actor,{reminders:"off"}),{status:400});
  assert.deepEqual(await setMailPreference(db,actor,{reminders:false}),{reminders:false});
  assert.deepEqual(await viewMailPreference(db,actor),{reminders:false});
  const before=outbound.length;
  await update("pending","pref-off");
  await runIdentityMail(db,env,send);
  assert.equal(outbound.length,before);
  await update("changes","pref-off-changes");
  await runIdentityMail(db,env,send);
  assert.equal(outbound.length,before+1);
  assert.equal(outbound.at(-1).get("ToAddress"),"updated@test.invalid");
  assert.equal((await setMailPreference(db,actor,{reminders:true})).reminders,true);
  await update("pending","pref-on");
  await runIdentityMail(db,env,send);
  assert.equal(outbound.length,before+2);
  assert.equal(outbound.at(-1).get("ToAddress"),"reviewer@test.invalid");
});
