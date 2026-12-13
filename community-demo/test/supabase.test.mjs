import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { api } from "../server/api.js";
import { verifyNavigationOtp } from "../server/navigation-auth.js";
import { createPostgresDatabase } from "../server/postgres-db.js";
import { createSupabaseObjectStore } from "../server/supabase-store.js";

const root = "/api/community";
const origin = "https://community.test";
const migration = new URL("../../supabase/migrations/20261129000100_community_pilot.sql",import.meta.url);
const mentorMigration = new URL("../../supabase/migrations/20261130000100_community_pilot_mentor_access.sql",import.meta.url);
const lockMigration = new URL("../../supabase/migrations/20261201000100_community_post_locked.sql",import.meta.url);
const numbersMigration = new URL("../../supabase/migrations/20261202000100_shared_account_numbers.sql",import.meta.url);
const identityMigration = new URL("../../supabase/migrations/20261203000100_community_identity.sql",import.meta.url);
const shortCodesMigration = new URL("../../supabase/migrations/20261203000200_short_join_codes.sql",import.meta.url);
const bioMigration = new URL("../../supabase/migrations/20261203000300_community_profile_bio.sql",import.meta.url);
const topicsMigration = new URL("../../supabase/migrations/20261204000100_community_topics.sql",import.meta.url);
const mailMigration = new URL("../../supabase/migrations/20261204000200_community_identity_mail.sql",import.meta.url);
const activityMigration = new URL("../../supabase/migrations/20261204000300_community_activity_registrations.sql",import.meta.url);
const mailPreferenceMigration = new URL("../../supabase/migrations/20261205000100_community_mail_preferences.sql",import.meta.url);
const notificationsMigration = new URL("../../supabase/migrations/20261205000200_community_notifications.sql",import.meta.url);
const circleMembersMigration = new URL("../../supabase/migrations/20261206000400_community_circle_members.sql",import.meta.url);
const helpfulMigration = new URL("../../supabase/migrations/20261206000500_community_answer_helpful.sql",import.meta.url);
const renewalMigration = new URL("../../supabase/migrations/20261206000800_community_membership_renewals.sql",import.meta.url);
const featuredMigration = new URL("../../supabase/migrations/20261206000900_community_featured_posts.sql",import.meta.url);
const schoolMigration = new URL("../../supabase/migrations/20261206001000_community_school.sql",import.meta.url);
const anonymousUid = "00000000-0000-4000-8000-000000000005";
const users = {
  operator:{id:"00000000-0000-4000-8000-000000000001",email:"operator@nav.local"},
  reader:{id:"00000000-0000-4000-8000-000000000002",email:"reader@nav.local",phone:"8613900000001",phone_confirmed_at:"2026-12-01T00:00:00Z"},
  writer:{id:"00000000-0000-4000-8000-000000000003",email:"writer@nav.local",phone:"+8613900000002",phone_confirmed_at:"2026-12-01T00:00:00Z"},
  mentor:{id:"00000000-0000-4000-8000-000000000004",email:"mentor@nav.local"},
  applicant:{id:"00000000-0000-4000-8000-000000000006",email:"applicant@nav.local"},
  visitor:{id:"00000000-0000-4000-8000-000000000007",email:"visitor@nav.local",is_anonymous:true},
};

function postgresDatabase(engine) {
  return createPostgresDatabase({
    begin:(isolation,run) => engine.transaction(async transaction => {
      await transaction.exec("SET TRANSACTION "+isolation);
      return run({
        async unsafe(statement,bindings = []) {
          try {
            const {rows,affectedRows} = await transaction.query(statement,bindings);
            return Object.assign(rows,{count:affectedRows});
          } catch (error) {
            console.error("Local PostgreSQL fixture",error.code,error.message);
            throw error;
          }
        },
      });
    }),
  });
}

function mockSupabase(context, work) {
  const files = new Map();
  const session = (name,access = "access-"+name) => Response.json({
    access_token:access,refresh_token:"refresh-"+name,expires_in:3600,user:users[name],
  });
  context.mock.method(globalThis,"fetch",async (input,options) => {
    const url = new URL(input);
    assert.equal(url.origin,"https://supabase.test");
    const headers = new Headers(options.headers);
    if (url.pathname === "/rest/v1/works") {
      assert.equal(headers.get("apikey"),"fixture-public-key");
      assert.equal(url.searchParams.get("visibility"),"eq.public");
      return Response.json(work.visibility === "public" && url.searchParams.get("id").includes(work.id) ? [work] : []);
    }
    if (url.pathname==="/auth/v1/token") {
      const data = JSON.parse(options.body);
      if (url.searchParams.get("grant_type") === "refresh_token") {
        const name = data.refresh_token?.replace(/^refresh-/,"");
        return Object.hasOwn(users,name) ? session(name,"fresh-"+name) : Response.json({}, {status:400});
      }
      const name = data.email?.split("@")[0];
      return data.password==="fixture-password" && users[name]?.email===data.email
        ? session(name) : Response.json({}, {status:400});
    }
    if (url.pathname==="/auth/v1/verify") {
      const data=JSON.parse(options.body);
      if (data.email==="limited@example.test") return Response.json({error_code:"over_request_rate_limit"},{status:429});
      if (data.email==="disabled@example.test") return Response.json({error_code:"otp_disabled"},{status:400});
      if (data.email==="expired@example.test") return Response.json({error_code:"otp_expired"},{status:400});
      if (data.email==="cancelled@example.test") throw new DOMException("Cancelled fixture","AbortError");
      const known=(data.type==="email"&&data.email==="verified@example.test")||
        (data.type==="sms"&&data.phone==="+8613900000001");
      return known&&data.token==="012345" ? session("reader") : Response.json({}, {status:403});
    }
    if (url.pathname==="/auth/v1/user") {
      const name = headers.get("Authorization")?.replace(/^Bearer (?:access|fresh)-/,"");
      return Object.hasOwn(users,name) ? Response.json(users[name]) : Response.json({}, {status:401});
    }
    if (url.pathname==="/auth/v1/logout") return new Response(null,{status:204});
    assert.equal(headers.get("Authorization"),"Bearer fixture-storage-key");
    const match = /^\/storage\/v1\/object\/(?:authenticated\/)?yimen-community-private(?:\/(.+))?$/.exec(url.pathname);
    assert.ok(match);
    if (options.method==="POST") {
      files.set(match[1],options.body.slice());
      return Response.json({Key:match[1]});
    }
    if (options.method==="DELETE") {
      for (const key of JSON.parse(options.body).prefixes) files.delete(key);
      return Response.json([]);
    }
    return files.has(match[1]) ? new Response(files.get(match[1])) : Response.json({}, {status:404});
  });
  return files;
}

test("依门账号和 PostgreSQL 社区库支持邀请、受控附件与恢复",async context=>{
  let pg=await PGlite.create();
  context.after(()=>pg.close());
  await pg.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean,email text,email_confirmed_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit integer);
    CREATE TABLE storage.objects(name text,bucket_id text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE POLICY old_read ON storage.objects FOR SELECT TO authenticated USING (true);
  `);
  for (const user of Object.values(users)) await pg.query("INSERT INTO auth.users(id,is_anonymous) VALUES ($1,$2)",[user.id,user.is_anonymous===true]);
  await pg.query("INSERT INTO auth.users(id,is_anonymous) VALUES ($1,true)",[anonymousUid]);
  await pg.exec(await readFile(migration,"utf8"));
  await pg.exec(`INSERT INTO yimen_community.pilot_members(owner,verifier,code_expires,verified_at)
    VALUES ('legacy-fixture','operator',0,42)`);
  await pg.exec(await readFile(mentorMigration,"utf8"));
  await pg.exec(await readFile(lockMigration,"utf8"));
  await pg.exec(await readFile(identityMigration,"utf8"));
  await pg.exec(await readFile(bioMigration,"utf8"));
  await pg.exec(await readFile(topicsMigration,"utf8"));
  await pg.exec(await readFile(mailMigration,"utf8"));
  await pg.exec(await readFile(mailPreferenceMigration,"utf8"));
  await pg.exec(await readFile(activityMigration,"utf8"));
  await pg.exec(await readFile(notificationsMigration,"utf8"));
  await pg.exec(await readFile(circleMembersMigration,"utf8"));
  await pg.exec(await readFile(helpfulMigration,"utf8"));
  await pg.exec(await readFile(renewalMigration,"utf8"));
  await pg.exec(await readFile(featuredMigration,"utf8"));
  await pg.exec(await readFile(schoolMigration,"utf8"));
  const lockChecks = await pg.query(`SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint
    WHERE conrelid='yimen_community.posts'::regclass AND contype='c'`);
  assert.ok(lockChecks.rows.some(({rule})=>rule.includes("locked") && rule.includes("author") && rule.includes("reviewer")));
  assert.deepEqual((await pg.query("SELECT id FROM yimen_community.circles")).rows,[]);
  const oldMember = await pg.query("SELECT verified_at,mentor_granted FROM yimen_community.pilot_members WHERE owner='legacy-fixture'");
  assert.deepEqual(oldMember.rows,[{verified_at:42,mentor_granted:0}]);
  await pg.exec(`INSERT INTO storage.objects VALUES ('old-object','work-media'),('protected','yimen-community-private');
    SET ROLE authenticated`);
  assert.deepEqual((await pg.query("SELECT name FROM storage.objects")).rows,[{name:"old-object"}]);
  await assert.rejects(pg.query("SELECT id FROM yimen_community.posts"),{code:"42501"});
  await assert.rejects(pg.query("SELECT evidence FROM yimen_community.identity_applications"),{code:"42501"});
  await assert.rejects(pg.query("SELECT owner FROM yimen_community.activity_registrations"),{code:"42501"});
  await assert.rejects(pg.query("SELECT owner FROM yimen_community.topic_supports"),{code:"42501"});
  await assert.rejects(pg.query("SELECT id FROM yimen_community.topic_rounds"),{code:"42501"});
  await assert.rejects(pg.query("SELECT owner FROM yimen_community.circle_members"),{code:"42501"});
  await assert.rejects(pg.query("SELECT owner FROM yimen_community.answer_helpful"),{code:"42501"});
  await pg.exec("RESET ROLE; SET ROLE yimen_community_runtime");

  const work = {id:"00000000-0000-4000-8000-000000000111",title:"联调导航作品",visibility:"public"};
  const files = mockSupabase(context,work);
  const env = {
    DB:postgresDatabase(pg),COMMUNITY_AUTH:"supabase",SUPABASE_URL:"https://supabase.test",
    SUPABASE_ANON_KEY:"fixture-public-key",COMMUNITY_STORAGE_SERVICE_KEY:"fixture-storage-key",
    COMMUNITY_REVIEWERS_IDS:users.operator.id,COMMUNITY_MENTORS_IDS:users.mentor.id,
    COMMUNITY_ACCOUNT_OTP_URL:"https://account.test/account-otp",
    COMMUNITY_NAVIGATION_URL:"https://navigation.test/project/",
  };
  env.ATTACHMENTS=createSupabaseObjectStore(env,"attachments");
  env.AVATARS=createSupabaseObjectStore(env,"avatars");
  function request(path=root,{cookies="",data,body,headers,previewUser} = {}) {
    const fields = new Headers({Origin:origin,...headers});
    if (cookies) fields.set("Cookie",cookies);
    if (data !== undefined) fields.set("Content-Type","application/json");
    return api(new Request(origin+path,{method:data!==undefined || body ? "POST":"GET",
      headers:fields,body:data!==undefined ? JSON.stringify(data) : body}),env,previewUser);
  }
  async function signIn(account) {
    const response = await request(root+"/login",{data:{account,password:"fixture-password"}});
    assert.equal(response.status,200);
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length,2);
    assert.ok(cookies.every(value=>/(?:^|; )HttpOnly; Secure; SameSite=Lax;/.test(value)));
    return cookies.map(value=>value.split(";")[0]).join("; ");
  }
  const anonymous = await request(root,{previewUser:users.operator});
  const guest=await anonymous.json();
  assert.equal(guest.user,null);
  assert.equal(guest.navigationOtpUrl,"https://account.test/account-otp");
  const submitOtp=(channel,contact,code)=>request(root+"/login",{data:{method:"otp",channel,contact,code}});
  assert.equal((await request(root+"/login",{headers:{Origin:"https://untrusted.test"},data:{}})).status,403);

  const operator=await signIn("operator"), reader=await signIn("reader"), writer=await signIn("writer@nav.local");
  const originalReader=(await (await request(root,{cookies:reader})).json()).user.id;
  const issuedBeforeMigration=await request(root+"/invite",{cookies:operator,data:{account:originalReader}});
  assert.equal(issuedBeforeMigration.status,200);
  const legacyInvite=(await issuedBeforeMigration.json()).code;
  await pg.exec("RESET ROLE");
  await pg.exec(await readFile(numbersMigration,"utf8"));
  await pg.exec("SET ROLE anon");
  await assert.rejects(pg.query("SELECT * FROM public.my_account_numbers()"),{code:"42501"});
  async function navigationUid(userId) {
    await pg.exec("RESET ROLE; SET ROLE authenticated");
    try {
      await pg.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[userId]);
      await assert.rejects(pg.query("SELECT user_id FROM yimen_account.account_numbers"),{code:"42501"});
      return (await pg.query("SELECT * FROM public.my_account_numbers()")).rows;
    } finally {
      await pg.exec("RESET ROLE; SET ROLE yimen_community_runtime");
    }
  }
  assert.deepEqual(await navigationUid(anonymousUid),[]);
  assert.deepEqual(await navigationUid(users.reader.id),[{uid:"0000001"}]);
  env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED="1";
  const readAccount = async cookies => (await (await request(root,{cookies})).json()).user;
  const numberedReader=await readAccount(reader);
  assert.equal(numberedReader.uid,"0000001");
  assert.match(numberedReader.joinCode,/^[A-Z2-9]{4}(?:-[A-Z2-9]{4}){2}$/);
  await pg.exec("RESET ROLE");
  await pg.exec(await readFile(shortCodesMigration,"utf8"));
  await pg.exec("SET ROLE yimen_community_runtime");
  assert.equal((await readAccount(reader)).joinCode,numberedReader.joinCode);
  const numberedWriter=await readAccount(writer);
  assert.equal(numberedWriter.uid,"0000002");
  assert.match(numberedWriter.joinCode,/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual(await navigationUid(users.writer.id),[{uid:numberedWriter.uid}]);
  await assert.rejects(pg.query("SELECT user_id FROM yimen_account.account_numbers"),{code:"42501"});
  assert.equal((await submitOtp("email","verified@example.test","999999")).status,400);
  assert.equal((await submitOtp("phone","+85362123456","012345")).status,400);
  // 取消语义跟随 #256 的上游契约：没有调用方 signal 的 AbortError 是上游超时(504)，
  // 499 只留给真实调用方取消；这里不再压平成「服务暂时不可用」。
  for (const [account,status,pattern] of [["limited",429,/验证次数/],["disabled",503,/暂时不可用/],
    ["expired",400,/过期/],["cancelled",504,/超时/]]) {
    const denied=await submitOtp("email",account+"@example.test","012345");
    assert.equal(denied.status,status);
    assert.equal(denied.headers.getSetCookie().length,0);
    assert.match((await denied.json()).error,pattern);
  }
  for (const [channel,contact] of [["email","verified@example.test"],["phone","13900000001"]]) {
    const res=await submitOtp(channel,contact,"012345");
    assert.equal(res.status,200);
    const cookies=res.headers.getSetCookie();
    assert.equal(cookies.length,2);
    assert.ok(cookies.every(value=>/(?:^|; )HttpOnly; Secure; SameSite=Lax;/.test(value)));
    const otpSession=await (await request(root,{cookies:cookies.map(value=>value.split(";")[0]).join("; ")})).json();
    assert.equal(otpSession.user.id,originalReader);
    assert.equal(otpSession.user.uid,numberedReader.uid);
    assert.equal(otpSession.user.joinCode,numberedReader.joinCode);
  }
  const {canReview} = await (await request(root,{cookies:operator})).json();
  assert.equal(canReview,true);
  assert.equal((await (await request(root+"/review",{cookies:operator})).json()).mentorAccess,false);
  assert.equal((await request(root+"/invite",{cookies:reader,data:{action:"open-mentor"}})).status,403);
  const opened=await request(root+"/invite",{cookies:operator,data:{action:"open-mentor"}});
  assert.deepEqual(await opened.json(),{mentorAccess:true});
  const mentor=await signIn("mentor");
  const mentorSession=await (await request(root,{cookies:mentor})).json();
  assert.equal(mentorSession.user.admitted,true);
  assert.equal(mentorSession.role,"mentor");
  await pg.query("UPDATE yimen_community.pilot_members SET verified_at=1 WHERE owner=$1",[mentorSession.user.id]);
  assert.equal((await request(root+"/profile",{cookies:mentor,data:{name:"依门通讯",handle:"mentor_demo"}})).status,200);
  const welcome=await request(root+"/posts",{cookies:mentor,data:{
    type:"letter",title:"试点交流安排",body:"欢迎补充近期遇到的问题。",token:"mentor-letter",
  }});
  assert.equal(welcome.status,201,JSON.stringify(await welcome.clone().json()));
  assert.equal((await (await request(root,{cookies:await signIn("mentor")})).json()).role,"mentor");
  env.COMMUNITY_MENTORS_IDS = "";
  assert.equal((await (await request(root,{cookies:mentor})).json()).user.admitted,false);
  env.COMMUNITY_MENTORS_IDS = users.mentor.id;
  const ids = {};
  for (const [name,cookies] of Object.entries({reader,writer})) {
    const {user} = await (await request(root,{cookies})).json();
    assert.equal(user.admitted,false);
    ids[name]=user.id;
    const path=root+"/invite";
    const lookup=account=>request(path,{cookies:operator,data:{account,action:"status"}});
    for (const account of [user.id,user.uid,user.joinCode.toLowerCase().replaceAll("-"," ")]) {
      assert.equal((await (await lookup(account)).json()).status,name==="reader" ? "pending" : "available");
    }
    assert.equal((await request(path,{cookies,data:{account:user.uid,action:"status"}})).status,403);
    let code=legacyInvite;
    if (name==="writer") {
      const batch=path+"/batch";
      const apply=(action,accounts)=>request(batch,{cookies:operator,data:{action,accounts}});
      const [issued,duplicate]=(await (await apply("issue",[user.joinCode,user.uid])).json()).results;
      assert.equal(issued.ok,true);
      assert.equal(duplicate.status,409);
      const [revoked]=(await (await apply("revoke",[user.uid])).json()).results;
      assert.equal(revoked.ok,true);
      assert.equal((await request(root+"/verify",{cookies,data:{code:issued.code}})).status,422);
      const [checked]=(await (await apply("status",[user.uid])).json()).results;
      assert.equal(checked.status,"inactive");
      assert.deepEqual(checked.history.map(event=>event.action).sort(),["invite_issued","invite_revoked"]);
      const response=await request(path,{cookies:operator,data:{account:user.joinCode}});
      assert.equal(response.status,200);
      code=(await response.json()).code;
      env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED="0";
      assert.equal((await readAccount(reader)).admitted,true);
      assert.equal((await readAccount(writer)).uid,undefined);
      assert.equal((await request(path,{cookies:operator,data:{account:user.uid}})).status,400);
    }
    if (name==="reader") {
      assert.equal((await request(root+"/verify",{cookies:writer,data:{code}})).status,422);
    }
    assert.equal((await request(root+"/verify",{cookies,data:{code}})).status,200);
    assert.equal((await request(root+"/verify",{cookies,data:{code}})).status,422);
  }
  env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED="1";
  assert.equal((await readAccount(writer)).uid,numberedWriter.uid);
  assert.equal((await readAccount(writer)).joinCode,numberedWriter.joinCode);
  const applicant = await signIn("applicant");
  const identity = root+"/identity";
  assert.equal((await request(identity,{cookies:applicant})).status,404);
  env.COMMUNITY_IDENTITY_GROUPS="依门测试群";
  const proof = new FormData();
  proof.set("groupName","依门测试群");
  proof.set("groupNickname","申请人");
  proof.set("evidence",new File([Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/B8AAwMCAO+jXMwAAAAASUVORK5CYII=","base64",
  )],"proof.png"));
  const submitted = await request(identity,{cookies:applicant,body:proof});
  assert.equal(submitted.status,200,JSON.stringify(await submitted.clone().json()));
  const {application} = await submitted.json();
  const inbox=root+"/notifications";
  const reviewNotice=(await (await request(inbox,{cookies:operator})).json()).pending;
  assert.equal(reviewNotice[0].path,"/review?identity="+application.id);
  assert.deepEqual((await (await request(inbox,{cookies:writer})).json()).pending,[]);
  const reviewIdentity = identity+"/applications/"+application.id;
  const mail = reviewIdentity+"/mail";
  assert.equal((await request(mail,{cookies:operator})).status,404);
  env.COMMUNITY_IDENTITY_MAIL_ENABLED="1";
  assert.equal((await request(mail,{cookies:writer})).status,403);
  assert.equal((await (await request(mail,{cookies:operator})).json()).events[0].kind,"pending");
  // 邮件偏好开关：本人可读写；非布尔值 400；未登录 401。
  // 前面的用例已用掉不少写操作配额，先清掉限频窗口，避免这里被 429 干扰。
  await pg.exec("RESET ROLE; DELETE FROM yimen_community.limits; SET ROLE yimen_community_runtime");
  const mailPreference = root+"/profile/mail";
  assert.equal((await request(mailPreference,{})).status,401);
  assert.equal((await (await request(mailPreference,{cookies:operator})).json()).reminders,true);
  const disabledMail = await request(mailPreference,{cookies:operator,data:{reminders:false}});
  assert.equal(disabledMail.status,200);
  assert.equal((await disabledMail.json()).reminders,false);
  assert.equal((await (await request(mailPreference,{cookies:operator})).json()).reminders,false);
  assert.equal((await request(mailPreference,{cookies:operator,data:{reminders:"off"}})).status,400);
  assert.equal((await request(reviewIdentity+"/evidence/0",{cookies:writer})).status,404);
  // 审核台队列走 .all()：确认 Postgres 适配器与本地适配器形状一致（此前只有 first/run/batch，正式后端会 TypeError）。
  assert.equal((await request(identity+"/queue",{cookies:writer})).status,403);
  const queue = await request(identity+"/queue",{cookies:operator});
  assert.equal(queue.status,200,JSON.stringify(await queue.clone().json()));
  assert.ok((await queue.json()).items.some(item=>item.id===application.id));
  const approval = await request(reviewIdentity,{cookies:operator,data:{action:"approve",revision:application.revision}});
  assert.equal(approval.status,200,JSON.stringify(await approval.clone().json()));
  const approvalData=await approval.json();
  assert.equal(approvalData.delivery.status,"available");
  const applicantId=(await readAccount(applicant)).id;
  await pg.query("UPDATE yimen_community.pilot_members SET code_expires=1 WHERE owner=$1",[applicantId]);
  const redispatch=await request(reviewIdentity,{cookies:operator,data:{action:"retry-invite",revision:approvalData.application.revision}});
  assert.equal(redispatch.status,200,JSON.stringify(await redispatch.clone().json()));
  assert.equal((await redispatch.json()).delivery.history.filter(event=>event.action==="identity_invite_renewed").length,1);
  assert.deepEqual((await (await request(inbox,{cookies:operator})).json()).pending,[]);
  assert.deepEqual((await (await request(inbox,{cookies:applicant})).json()).notices.map(item=>item.path),["/join"]);
  assert.equal((await request(reviewIdentity+"/evidence/0",{cookies:operator})).status,404);
  const queuedMail=(await (await request(mail,{cookies:operator})).json()).events;
  assert.deepEqual(queuedMail,[{kind:"approved",waiting:true}]);
  assert.equal((await request(mail,{cookies:operator,data:{deliveryId:"missing"}})).status,409);
  const accept = identity+"/invitations/"+application.id+"/accept";
  assert.equal((await readAccount(applicant)).admitted,false);
  assert.equal((await request(accept,{cookies:writer,data:{}})).status,409);
  assert.equal((await request(accept,{cookies:applicant,data:{}})).status,200);
  assert.equal((await readAccount(applicant)).admitted,true);
  const delivery=(await (await request(reviewIdentity,{cookies:operator})).json()).delivery;
  assert.equal(delivery.status,"used");
  assert.ok(delivery.history.some(event=>event.action==="identity_invite_accepted"));
  delete env.COMMUNITY_IDENTITY_GROUPS;
  assert.equal((await readAccount(applicant)).admitted,true);
  const renewed = await request(root,{cookies:"__Host-yimen-access=expired; __Host-yimen-refresh=refresh-reader"});
  assert.equal((await renewed.json()).user.admitted,true);
  assert.ok(renewed.headers.getSetCookie()[0].includes("fresh-reader"));
  assert.deepEqual((await (await request(root,{cookies:reader})).json()).posts.map(post=>post.title),["试点交流安排"]);

  const fields = {type:"question",title:"一次跨校答疑",body:"怎样记录科研组会的问题？",token:"pilot-post"};
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const form = new FormData();
  form.set("content",JSON.stringify(fields));
  form.set("attachment",new File([bytes],"问题提纲.pdf",{type:"application/pdf"}));
  const posted=await request(root+"/posts",{cookies:writer,body:form});
  assert.equal(posted.status,201,JSON.stringify(await posted.clone().json()));
  const {id:post}=await posted.json();
  assert.ok(files.has("attachments/"+post));

  const answered=await request(root+"/posts/"+post+"/replies",{cookies:reader,data:{body:"我会先分出背景和下一步。",token:"answer"}});
  assert.equal(answered.status,201,JSON.stringify(await answered.clone().json()));
  const queryFeed=async (scope, extra={}) => {
    const response=await request(root+"/posts?"+new URLSearchParams({view:scope,...extra}),{cookies:writer});
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    return response.json();
  };
  const exactSearch=await queryFeed("question",{q:"背景",sort:"hot"});
  assert.deepEqual(exactSearch.posts.map(item=>item.id),[post]);
  assert.ok(exactSearch.matches[post]);
  const newest=await queryFeed("all",{sort:"newest",limit:"1"});
  assert.deepEqual(newest.posts.map(item=>item.id),[post]);
  assert.ok(newest.cursor);
  const older=await queryFeed("all",{sort:"newest",limit:"1",cursor:newest.cursor});
  assert.equal(older.posts[0].type,"letter");
  const highlight=await request(root+"/feed/highlights",{cookies:writer});
  assert.equal(highlight.status,200);
  assert.equal((await highlight.json()).posts[0].type,"letter");
  const repliesToWriter=await request(root+"/feed/replies",{cookies:writer});
  assert.equal(repliesToWriter.status,200);
  assert.deepEqual((await repliesToWriter.json()).items.map(item=>item.post),[post]);
  assert.equal((await request(root+"/posts/"+post+"/save",{cookies:reader,data:{saved:true}})).status,200);
  const {id:replyId}=await answered.json();
  assert.equal((await request(root+"/posts/"+post+"/accept",{cookies:writer,data:{replyId}})).status,200);
  // #305 PostgreSQL 上的「有用」：一人一票、可取消、不能给自己点，匿名会话即使有加入记录也不能投。
  const helpfulPath=root+"/posts/"+post+"/replies/"+replyId+"/helpful";
  const markHelpful=async (cookies,helpful=true)=>{
    const response=await request(helpfulPath,{cookies,data:{helpful}});
    return {status:response.status,data:await response.json()};
  };
  assert.deepEqual((await markHelpful(writer)).data,{helpful:true,helpfulCount:1});
  assert.deepEqual((await markHelpful(writer)).data,{helpful:true,helpfulCount:1});
  assert.deepEqual((await markHelpful(mentor)).data,{helpful:true,helpfulCount:2});
  assert.equal((await markHelpful(reader)).status,403);
  assert.deepEqual((await markHelpful(mentor,false)).data,{helpful:false,helpfulCount:1});
  const visitor=await signIn("visitor");
  // #288 起匿名会话在 identity() 阶段就被当作未登录，不会进入试点成员判定；
  // 即使有人给匿名账号插了成员资格，点赞也必须失败。
  assert.equal(await readAccount(visitor),null);
  await pg.query(`INSERT INTO yimen_community.pilot_members(owner,verifier,code_expires,verified_at)
    VALUES ($1,'operator',0,$2)`,[users.visitor.id,Date.now()]);
  const anonymousVote=await markHelpful(visitor);
  // 匿名会话在 requireMember 之前就被当作未登录，返回 401。
  assert.equal(anonymousVote.status,401);
  assert.match(anonymousVote.data.error,/登录/);
  await pg.query("DELETE FROM yimen_community.pilot_members WHERE owner=$1",[users.visitor.id]);
  const helpfulThread=(await (await request(root+"/posts/"+post,{cookies:writer})).json()).post;
  const helpfulAnswer=helpfulThread.replies.find(reply=>reply.id===replyId);
  assert.deepEqual([helpfulAnswer.helpfulCount,helpfulAnswer.markedHelpful],[1,true]);
  // #228 分页：PostgreSQL 上按最近活跃翻页，游标接着取下一页，单帖可以直达。
  const firstPage=await (await request(root+"/posts?limit=1",{cookies:reader})).json();
  assert.deepEqual(firstPage.posts.map(item=>item.id),[post]);
  assert.ok(firstPage.cursor);
  const secondPage=await (await request(root+"/posts?limit=1&cursor="+encodeURIComponent(firstPage.cursor),{cookies:reader})).json();
  assert.deepEqual(secondPage.posts.map(item=>item.title),["试点交流安排"]);
  assert.equal(secondPage.cursor,null);
  assert.equal((await (await request(root+"/posts/"+post,{cookies:reader})).json()).post.accepted,replyId);
  const pagedSnapshot=await (await request(root,{cookies:reader})).json();
  assert.equal(pagedSnapshot.postsCursor,null);
  assert.deepEqual(pagedSnapshot.saved,[post]);
  const lock = (cookies,locked) => request(root+"/posts/"+post+"/lock",{cookies,data:{locked}});
  assert.deepEqual(await (await lock(operator,true)).json(),{locked:"reviewer"});
  assert.equal((await request(root+"/posts/"+post+"/replies",{cookies:reader,data:{body:"补充一句。",token:"locked"}})).status,409);
  assert.equal((await (await request(root+"/posts/"+post,{cookies:reader})).json()).post.locked,"reviewer");
  assert.equal((await lock(writer,false)).status,403);
  assert.deepEqual(await (await lock(operator,false)).json(),{locked:null});
  // #303 PostgreSQL 上的站内通知：回答、采纳、版务关闭回复各一条，已读与「回复我的」共用。
  const forumInbox=async cookies=>{
    const response=await request(root+"/inbox",{cookies});
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    return response.json();
  };
  const writerInbox=await forumInbox(writer);
  assert.deepEqual(writerInbox.items.map(item=>[item.kind,item.anchor]),[["locked",""],["reply","reply-"+replyId]]);
  assert.equal(writerInbox.unread,2);
  assert.deepEqual((await forumInbox(reader)).items.map(item=>item.kind),["accepted"]);
  const marked=await request(root+"/inbox/read",{cookies:writer,data:{replies:[replyId]}});
  assert.deepEqual(await marked.json(),{unread:1});
  assert.deepEqual((await (await request(root+"/feed/replies",{cookies:writer})).json()).items.map(item=>item.unread),[false]);
  assert.equal((await (await request(root,{cookies:writer})).json()).unreadNotifications,1);
  const lockEvents = await pg.query("SELECT action FROM yimen_community.moderation_events WHERE target=$1",[post]);
  assert.deepEqual(lockEvents.rows.map(row=>row.action).sort(),["replies_locked","replies_unlocked"]);
  // #226 PostgreSQL 上的私密圈隔离与版主范围。
  const circleCreated=await request(root+"/circles",{cookies:writer,data:{name:"联调私密圈",description:"组内交流。",visibility:"private"}});
  assert.equal(circleCreated.status,201);
  const privateCircle=(await circleCreated.json()).id;
  const circlePost=await request(root+"/posts",{cookies:writer,data:{title:"组内安排",body:"本周组会改到周五。",type:"discussion",token:"circle-post",circle:privateCircle}});
  assert.equal(circlePost.status,201,JSON.stringify(await circlePost.clone().json()));
  const circlePostId=(await circlePost.json()).id;
  assert.equal((await request(root+"/posts/"+circlePostId,{cookies:reader})).status,404);
  assert.ok(!(await (await request(root,{cookies:reader})).json()).circles.some(item=>item.id===privateCircle));
  assert.equal((await request(root+"/posts",{cookies:reader,data:{title:"闯入",body:"试试能否发帖。",type:"discussion",token:"sneak",circle:privateCircle}})).status,400);
  const readerProfile=(await (await request(root,{cookies:reader})).json()).user.profile.id;
  const manageCircle=data=>request(root+"/circles/"+privateCircle+"/manage",{cookies:writer,data});
  assert.equal((await manageCircle({action:"add",profile:readerProfile})).status,200);
  assert.equal((await manageCircle({action:"role",profile:readerProfile,role:"moderator"})).status,200);
  assert.equal((await request(root+"/posts/"+circlePostId,{cookies:reader})).status,200);
  assert.equal((await request(root+"/posts/"+post+"/hide",{cookies:reader,data:{reason:"跨圈尝试。"}})).status,403);
  assert.deepEqual(await (await request(root+"/posts/"+circlePostId+"/lock",{cookies:reader,data:{locked:true}})).json(),{locked:"reviewer"});
  assert.equal((await manageCircle({action:"remove",profile:readerProfile})).status,200);
  assert.equal((await request(root+"/posts/"+circlePostId,{cookies:reader})).status,404);
  const riskForm=new FormData();
  riskForm.set("content",JSON.stringify({
    body:"网传下周考试取消，请留意。",parent:replyId,token:"risk-followup",
  }));
  riskForm.set("attachment",new File([bytes],"情况说明.pdf",{type:"application/pdf"}));
  const riskResponse=await request(root+"/posts/"+post+"/replies",{cookies:writer,body:riskForm});
  assert.equal(riskResponse.status,201);
  const risk=await riskResponse.json();
  assert.equal(risk.decision,"review");
  const riskAttachment=root+"/posts/"+post+"/replies/"+risk.id+"/attachment";
  assert.equal((await request(riskAttachment,{cookies:reader})).status,404);
  const furtherRisk=async token=>(await request(root+"/posts/"+post+"/replies",{
    cookies:writer,data:{body:"网传考试取消。",token},
  })).json();
  const secondRisk=await furtherRisk("second-risk");
  assert.match(secondRisk.reason,/^风险待复核/);
  const thirdRisk=await furtherRisk("third-risk");
  assert.match(thirdRisk.reason,/^优先复核.*近 24 小时/);
  const held=(await (await request(root+"/review",{cookies:operator})).json()).pending;
  assert.equal(held[0].id,thirdRisk.id);
  assert.equal(held[0].level,"priority");
  assert.deepEqual(new Set(held.slice(1).map(item=>item.id)),new Set([risk.id,secondRisk.id]));
  assert.equal((await request(root+"/review/"+risk.id,{cookies:operator,data:{verdict:"allow"}})).status,200);
  assert.equal((await request(riskAttachment,{cookies:reader})).status,200);
  await pg.query(`INSERT INTO yimen_community.reports(id,post,reporter,reason,date)
    SELECT 'report-' || lpad(i::text,3,'0'),$1,'reporter-' || i,'spam','2026-12-02T02:00:00Z'
    FROM generate_series(1,102) AS i`,[post]);
  const reviewPage=await (await request(root+"/review",{cookies:operator})).json();
  assert.equal(reviewPage.reports.length,100);
  assert.equal(reviewPage.reports.at(-1).id,"report-100");
  assert.ok(reviewPage.cursors.reports);
  const nextReports=await (await request(root+"/review/page?"+new URLSearchParams({
    queue:"reports",cursor:reviewPage.cursors.reports,
  }),{cookies:operator})).json();
  assert.deepEqual(nextReports.reports.map(item=>item.id),["report-101","report-102"]);
  assert.equal(nextReports.cursors.reports,null);
  const original = {title:"习题讨论",body:"分享本周练习心得。"};
  const extra = await (await request(root+"/posts",{cookies:writer,data:{...original,type:"experience",token:"edited-post",
    resource:"work:"+work.id}})).json();
  const editPath = root+"/posts/"+extra.id;
  const edited = await request(editPath+"/edit",{cookies:writer,data:{original,title:"习题与讨论",body:original.body}});
  assert.equal(edited.status,200);
  assert.equal((await (await request(editPath,{cookies:reader})).json()).post.title,"习题与讨论");
  const workPath=root+"/works/"+work.id;
  assert.equal((await request(workPath)).status,401);
  const related = await (await request(workPath,{cookies:reader})).json();
  assert.equal(related.work.url,"https://navigation.test/project/website/"+work.id);
  assert.deepEqual(related.posts.map(post=>post.id),[extra.id]);
  assert.equal((await request(editPath+"/report",{cookies:reader,data:{reason:"spam"}})).status,200);
  assert.equal((await request(editPath+"/hide",{cookies:operator,data:{reason:"测试下架及结案。"}})).status,200);
  assert.deepEqual((await (await request(workPath,{cookies:reader})).json()).posts,[]);
  const reportHistory = await (await request(root+"/reports/mine",{cookies:reader})).json();
  assert.equal(reportHistory.reports[0].action,"report_hidden");
  assert.equal((await request(editPath,{cookies:reader})).status,404);
  assert.equal((await request(editPath+"/restore",{cookies:operator,data:{reason:"测试恢复原帖。"}})).status,200);
  assert.equal((await request(editPath,{cookies:reader})).status,200);
  work.visibility = "private";
  assert.equal((await request(workPath,{cookies:reader})).status,404);
  const hiddenAssociation = await (await request(editPath,{cookies:reader})).json();
  assert.equal(hiddenAssociation.post.resource,null);
  assert.equal(hiddenAssociation.post.navigationWork,undefined);
  assert.equal((await request(root+"/posts",{cookies:writer,data:{...original,type:"experience",token:"private-work",
    resource:"work:"+work.id}})).status,409);
  work.visibility = "public";
  const filePath=root+"/posts/"+post+"/attachment";
  const received=await request(filePath,{cookies:reader});
  assert.deepEqual(Buffer.from(await received.arrayBuffer()),bytes);
  assert.equal((await request(filePath,{cookies:mentor})).status,200);
  const topicPath=root+"/topics";
  const round=await request(topicPath+"/rounds",{cookies:mentor,data:{title:"科研经验征集"}});
  assert.equal(round.status,201);
  const topicRound=(await round.json()).id;
  const topic=await request(root+"/posts",{cookies:reader,data:{
    type:"discussion",title:"准备初次组会",body:"第一次组会需要准备什么？",token:"pg-topic",topicRound,
  }});
  assert.equal(topic.status,201);
  const topicId=(await topic.json()).id;
  const entry=topicPath+"/posts/"+topicId;
  for(let count=0;count<2;count++) {
    assert.equal((await request(entry+"/support",{cookies:writer,data:{supported:true}})).status,200);
  }
  assert.equal((await request(root+"/posts/"+topicId+"/replies",{cookies:writer,data:{
    body:"我也有这个问题。",token:"pg-topic-reply",
  }})).status,201);
  assert.equal((await request(entry+"/select",{cookies:mentor,data:{}})).status,200);
  const official=await request(root+"/posts",{cookies:mentor,data:{
    type:"letter",title:"如何准备第一次组会",body:"可以先列问题和读过的参考资料。",token:"pg-topic-answer",answersTopic:topicId,
  }});
  assert.equal(official.status,201);
  const answerId=(await official.json()).id;
  const board=await (await request(topicPath+"?sort=participants",{cookies:writer})).json();
  assert.deepEqual(board.topics.map(row=>[row.id,row.supports,row.participants,row.answerId]),[[topicId,1,1,answerId]]);
  assert.equal((await (await request(topicPath+"/posts/"+answerId,{cookies:reader})).json()).source.id,topicId);
  assert.equal((await request(topicPath+"/rounds/"+topicRound+"/close",{cookies:mentor,data:{}})).status,200);
  assert.equal((await request(entry+"/support",{cookies:writer,data:{supported:false}})).status,409);

  // 合并 main 后前面的用例变多，写操作配额（25/分钟）会先被用掉；清一次窗口再继续。
  await pg.exec("RESET ROLE; DELETE FROM yimen_community.limits; SET ROLE yimen_community_runtime");
  const activity=await request(root+"/posts",{cookies:writer,data:{
    type:"activity",title:"线上组会答疑",body:"交流公开文献和组会经验。",token:"activity-post",capacity:1,
    startsAt:new Date(Date.now()+3600_000).toISOString(),
  }});
  assert.equal(activity.status,201,JSON.stringify(await activity.clone().json()));
  const activityPath=root+"/activities/"+(await activity.json()).id;
  const register=cookies=>request(activityPath+"/registration",{cookies,data:{registered:true}});
  assert.equal((await register(applicant)).status,403);
  assert.equal((await register(reader)).status,200);
  assert.equal((await register(writer)).status,409);
  assert.equal((await (await request(activityPath,{cookies:reader})).json()).myRegistration,true);
  const stopped=await request(root+"/invite",{cookies:operator,data:{action:"stop-mentor"}});
  assert.deepEqual(await stopped.json(),{mentorAccess:false});
  assert.equal((await request(filePath,{cookies:mentor})).status,403);
  const suspendedMentor=await (await request(root,{cookies:await signIn("mentor")})).json();
  assert.equal(suspendedMentor.user.admitted,false);
  assert.deepEqual(suspendedMentor.posts,[]);

  const disabled=await request(root+"/invite",{cookies:operator,data:{account:ids.reader,action:"suspend"}});
  assert.equal(disabled.status,200);
  assert.equal((await (await request(root,{cookies:reader})).json()).user.admitted,false);
  assert.equal((await request(filePath,{cookies:reader})).status,403);
  assert.equal((await request(root+"/posts/"+post+"/replies",{cookies:reader,data:{body:"仍尝试发送。",token:"stopped"}})).status,403);

  await pg.exec("RESET ROLE");
  const savedData = await pg.dumpDataDir();
  await pg.close();
  pg=await PGlite.create({loadDataDir:savedData});
  await pg.exec("SET ROLE yimen_community_runtime");
  env.DB=postgresDatabase(pg);
  env.ATTACHMENTS=createSupabaseObjectStore(env,"attachments");
  const restored = await (await request(root,{cookies:writer})).json();
  const restoredPost=restored.posts.find(item=>item.id===post);
  assert.equal(restoredPost.title,fields.title);
  assert.equal(restoredPost.accepted,replyId);
  assert.equal(restoredPost.example,false);
  assert.deepEqual(Buffer.from(await (await request(filePath,{cookies:writer})).arrayBuffer()),bytes);
  const logout=await request(root+"/logout",{cookies:writer,data:{}});
  assert.ok(logout.headers.getSetCookie().every(value=>value.endsWith("Max-Age=0")));
});

test("社区核验按上游契约区分调用方取消(499)与上游超时(504)",async ()=>{
  const env={COMMUNITY_ACCOUNT_OTP_URL:"https://account.test/account-otp",
    SUPABASE_URL:"https://supabase.test",SUPABASE_ANON_KEY:"fixture-public-key"};
  const data={channel:"email",contact:"reader@example.test",code:"012345"};
  const cancelled=new AbortController();
  cancelled.abort();
  await assert.rejects(verifyNavigationOtp(env,data,{signal:cancelled.signal,
    fetchImpl:async()=>{ throw new DOMException("caller cancelled","AbortError"); }}),
  error=>error.status===499);
  await assert.rejects(verifyNavigationOtp(env,data,{
    fetchImpl:async()=>{ throw new DOMException("upstream timeout","AbortError"); }}),
  error=>error.status===504);
});
