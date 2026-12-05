import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { confirmedOtpContact, isOtpCode, maskOtpContact, normalizeOtpContact, otpInvalid, otpSent, otpUnavailable,
  otpVerificationFailure, recordOtpOutcome } from './account-otp.js';
import { aliyunRequest, verifyAuthWebhook } from '../workers/lib/account-delivery.mjs';
import { makeAccountOtp } from '../workers/functions/account-otp.mjs';

const userId = 'c0ffee00-0000-4000-8000-000000000001';
const sessionId = 'c0ffee00-0000-4000-8000-000000000002';
const old = {id:userId,email:'reader@nav.local',created_at:'2025-01-01T00:00:00Z',app_metadata:{provider:'email'}};
const fresh = {...old,email:'reader@example.test',created_at:'2026-11-02T00:00:00Z',email_confirmed_at:'2026-11-02T00:00:00Z'};
const now = Date.parse('2026-11-03T00:00:00Z');
const fakeKey = Buffer.alloc(32,0x37);
const secret = 'v1,whsec_'+fakeKey.toString('base64');
const env = {
  ACCOUNT_OTP_ENABLED:'1',ACCOUNT_OTP_EMAIL_ENABLED:'1',ACCOUNT_OTP_SMS_ENABLED:'1',
  ACCOUNT_OTP_HMAC_SECRET:'fixture-account-secret-do-not-use-0000',
  SUPABASE_URL:'https://fixture.example.test',SUPABASE_ANON_KEY:'anon-fixture',SUPABASE_SERVICE_ROLE_KEY:'admin-fixture',
  SUPABASE_SEND_EMAIL_HOOK_SECRET:secret,SUPABASE_SEND_SMS_HOOK_SECRET:secret,
  ALIYUN_ACCESS_KEY_ID:'fixture',ALIYUN_ACCESS_KEY_SECRET:'fixture',EMAIL_FROM:'no-reply@example.test',
  ALIYUN_SMS_ACCESS_KEY_ID:'fixture',ALIYUN_SMS_ACCESS_KEY_SECRET:'fixture',ALIYUN_SMS_SIGN_NAME:'依门',ALIYUN_SMS_TEMPLATE_CODE:'SMS_123456',
};
const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
const token = (method = 'password', secondsAgo = 1, sub = userId) =>
  'ignored.'+encode({sub,session_id:sessionId,amr:[{method,timestamp:now/1000-secondsAgo}]})+'.fixture';
const inbound = (data,bearer) => new Request('https://fixture.example.test/account-otp',{
  method:'POST',headers:{...(bearer ? {Authorization:'Bearer '+bearer}:{}),'CF-Connecting-IP':'192.0.2.6'},
  body:JSON.stringify(data),
});
const signed = (body, elapsed = 0) => {
  const raw=JSON.stringify(body), id='event-fixture', ts=String(now/1000-elapsed);
  const signature = createHmac('sha256',fakeKey).update(id+'.'+ts+'.'+raw).digest('base64');
  return [raw,{'webhook-id':id,'webhook-timestamp':ts,'webhook-signature':'v1,'+signature}];
};
function fixture(user = old, cfg = {}) {
  let issued, adminBody;
  const messages=[], requests=[], outcomes=[];
  const respond = (json,status=200) => Response.json(json,{status});
  const handlers = makeAccountOtp({
    now:()=>now,observe:entry=>outcomes.push(JSON.parse(entry)),
    send:async (_,channel,contact,code,binding)=>{messages.push({channel,contact,code,binding});},
    http:async (url,options) => {
      const path=new URL(url).pathname, data=options.body?JSON.parse(options.body):{};
      requests.push({path,data,headers:options.headers});
      if (path.endsWith('/account_otp_settings')) return respond({cutover:'2026-11-01T00:00:00Z',signups:cfg.signups!==false});
      if (path.endsWith('/account_otp_charge')) return respond(cfg.limit!==true);
      if (path.endsWith('/account_otp_hints')) return respond({email:'hint@example.net',phone:'13900000001'});
      if (path.endsWith('/account_otp_begin_binding')) {issued=data;return respond(true);}
      if (path.endsWith('/account_otp_verify_binding')) {
        if (!data.p_allow_apply || issued?.p_id!==data.p_id || issued?.p_session!==data.p_session || issued?.p_user!==data.p_user || issued?.p_digest!==data.p_digest) return respond(null);
        return respond({channel:issued.p_channel,contact:issued.p_contact,applied:false});
      }
      if (path.endsWith('/account_otp_abandon_binding')) {issued=null;return respond(null);}
      if (path.endsWith('/otp')) return respond({message:'上游不同结果'},cfg.upstream || 200);
      if (path==='/auth/v1/user') return respond(user);
      if (path.startsWith('/auth/v1/admin/users/')) {adminBody=data;return respond(user,cfg.writeStatus||200);}
      throw new Error(path);
    },
  });
  return {...handlers,requests,messages,outcomes,admin:()=>adminBody};
}

test('结果日志只把 2xx 记为已接收，取消与缺失状态分开归类',()=>{
  const capture=status=>{
    const lines=[];
    recordOtpOutcome({ACCOUNT_OTP_OUTCOME_LOG:'1'},'hosted-verification','email',status,
      line=>lines.push(JSON.parse(line)));
    assert.equal(lines.length,1);
    return lines[0].result;
  };
  assert.equal(capture(200),'accepted');
  assert.equal(capture(299),'accepted');
  assert.equal(capture(0),'unknown');
  assert.equal(capture(undefined),'unknown');
  assert.equal(capture(499),'cancelled');
  assert.equal(capture(504),'unavailable');
  assert.equal(capture(503),'unavailable');
  assert.equal(capture(429),'limited');
  assert.equal(capture(400),'rejected');
  const off=[];
  recordOtpOutcome({},'send-request','email',200,line=>off.push(line));
  assert.deepEqual(off,[]);
});

test('两站共用核验反馈，过期、限频和渠道不可用各有状态',()=>{
  assert.deepEqual(otpVerificationFailure(400,'otp_expired'),{status:400,message:otpInvalid});
  assert.equal(otpVerificationFailure(429).status,429);
  for (const args of [[503],[undefined],[400,'otp_disabled'],[400,'provider_disabled']]) {
    assert.deepEqual(otpVerificationFailure(...args),{status:503,message:otpUnavailable});
  }
});

test('可选观测只记录操作、渠道与结果，发码受限与绑定核验分开',async ()=>{
  const limited=fixture(fresh,{limit:true});
  const loggedEnv={...env,ACCOUNT_OTP_OUTCOME_LOG:'1'};
  const body={action:'send',mode:'login',channel:'email',contact:'reader@example.test'};
  assert.equal((await limited.handle(inbound(body),env)).status,429);
  assert.deepEqual(limited.outcomes,[]);
  assert.equal((await limited.handle(inbound(body),loggedEnv)).status,429);
  assert.deepEqual(limited.outcomes,[{event:'account_otp',version:1,operation:'send-request',channel:'email',result:'limited'}]);
  const rejectedUpstream=fixture(fresh,{upstream:503});
  assert.deepEqual(await (await rejectedUpstream.handle(inbound(body),loggedEnv)).json(),{message:otpSent});
  assert.deepEqual(rejectedUpstream.outcomes.map(item=>[item.operation,item.result]),[
    ['hosted-send','unavailable'],['send-request','accepted'],
  ]);
  const success=fixture(fresh), proof=token('otp');
  const sent=await success.handle(inbound({action:'bind-send',channel:'phone',contact:'13900000001'},proof),loggedEnv);
  const {id}=await sent.json();
  const code=success.messages[0].code;
  assert.equal((await success.handle(inbound({action:'bind-verify',id,code},proof),loggedEnv)).status,200);
  assert.deepEqual(success.outcomes.map(item=>[item.operation,item.channel,item.result]),[
    ['binding-delivery','phone','accepted'],['binding-verification','phone','accepted'],
  ]);
  const encoded=JSON.stringify(success.outcomes);
  for(const value of [id,userId,'13900000001',code,proof,env.ACCOUNT_OTP_HMAC_SECRET]) assert.ok(!encoded.includes(value));
});

test('大陆号码统一为 +86，拒绝海外号码、假邮箱及超长输入，不公开完整联系方式', () => {
  assert.equal(normalizeOtpContact('phone','86 138-0013-8000'),'+8613800138000');
  assert.equal(normalizeOtpContact('phone','+85362123456'),'');
  assert.equal(normalizeOtpContact('email',' A@Example.test '),'a@example.test');
  assert.equal(normalizeOtpContact('email','legacy@nav.local'),'');
  assert.equal(normalizeOtpContact('email','a'.repeat(255)+'@example.test'),'');
  assert.equal(maskOtpContact('email','user@example.test'),'u•••@example.test');
  assert.equal(maskOtpContact('phone','13800138000'),'+8613••••8000');
  assert.equal(isOtpCode('012345'),true);
  assert.equal(isOtpCode('12x345'),false);
});

test('手机核验判据与主站账号安全页共用：号码要规范化成功且 confirmed_at 已写入', () => {
  const verified={phone:'+8613800138000',phone_confirmed_at:'2026-11-02T00:00:00Z'};
  assert.equal(confirmedOtpContact(verified,'phone'),'+8613800138000');
  assert.equal(confirmedOtpContact({phone:verified.phone},'phone'),'');
  assert.equal(confirmedOtpContact({...verified,phone_confirmed_at:''},'phone'),'');
  assert.equal(confirmedOtpContact({...verified,phone:'+85362123456'},'phone'),'');
  assert.equal(confirmedOtpContact(undefined,'phone'),'');
  assert.equal(confirmedOtpContact({email:'reader@example.test',email_confirmed_at:'2026-11-02T00:00:00Z'},'email'),
    'reader@example.test');
  // 社区只取「已确认的手机号」这一步，主站额外的旧账号与切站判断留在 verifiedContact 里。
  assert.equal(confirmedOtpContact({...verified,created_at:'2025-01-01T00:00:00Z'},'phone'),'+8613800138000');
});

test('登录不会创建账号；发码请求不透露上游是否找到账号', async () => {
  const a=fixture(old,{upstream:200}), b=fixture(old,{upstream:422});
  for(const item of [a,b]) {
    const queued=[];
    const res=await item.handle(inbound({action:'send',mode:'login',channel:'email',contact:'a@example.test'}),env,{waitUntil: promise=>queued.push(promise)});
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{message:otpSent});
    await Promise.all(queued);
    assert.equal(item.requests.find(row=>row.path.endsWith('/otp')).data.create_user,false);
  }
  const res=await a.handle(inbound({action:'send',mode:'register',channel:'phone',contact:'13900000001'}),env);
  assert.equal(res.status,200);
  assert.equal(a.requests.at(-1).data.create_user,true);
  const paused=fixture(old,{signups:false});
  assert.equal((await paused.handle(inbound({action:'send',mode:'register',channel:'phone',contact:'13900000001'}),env)).status,503);
  assert.equal(paused.requests.some(row=>row.path.endsWith('/otp')),false);
});

test('本人只能读掩过的提示，未登录、匿名或过期身份不能绑定', async () => {
  const f=fixture(), status=await f.handle(inbound({action:'status'},token()),env), body=await status.json();
  assert.equal(status.status,200);
  assert.equal(body.legacy,true);
  assert.equal(body.contacts.phone.bound,false);
  assert.match(body.contacts.email.hint,/•••/);
  assert.equal(JSON.stringify(body).includes('hint@example.net'),false);
  const data={action:'bind-send',channel:'phone',contact:'13900000001'};
  assert.equal((await f.handle(inbound(data),env)).status,401);
  assert.equal((await f.handle(inbound(data,token('password',601)),env)).status,401);
  assert.equal((await f.handle(inbound(data,token('password',1,sessionId)),env)).status,401);
  const anonymous=fixture({...old,is_anonymous:true});
  assert.equal((await anonymous.handle(inbound(data,token()),env)).status,401);
  assert.equal(f.messages.length,0);
});

test('旧密码加一次新验证码，只改原 UUID；错误验证码不会触及管理员接口', async () => {
  const f=fixture(), proof=token();
  const start=await f.handle(inbound({action:'bind-send',channel:'phone',contact:'13900000001'},proof),env);
  assert.equal(start.status,200);
  const {id}=await start.json();
  const code=f.messages[0].code;
  const wrong=code==='000000'?'123456':'000000';
  assert.equal((await f.handle(inbound({action:'bind-verify',id,code:wrong},proof),env)).status,400);
  assert.equal(f.admin(),undefined);
  assert.equal((await f.handle(inbound({action:'bind-verify',id,code},proof),env)).status,200);
  const req=f.requests.find(row=>row.path==='/auth/v1/admin/users/'+userId);
  assert.equal(req.headers.apikey,'admin-fixture');
  assert.equal(req.data.phone,'+8613900000001');
  assert.equal(req.data.phone_confirm,true);
  assert.equal(req.data.app_metadata.yimen_verified_contacts.phone,'+8613900000001');
  assert.match(req.data.password,/^[A-Za-z0-9_-]{32}@Aa9!$/);
  assert.equal(Object.hasOwn(req.data.app_metadata,'provider'),false);
});

test('使用现有验证码证明后可更换；目标已占用时释放失败申请，不返回他人数据', async () => {
  const f=fixture(fresh,{writeStatus:422}), proof=token('otp');
  const res=await f.handle(inbound({action:'bind-send',channel:'phone',contact:'13900000001'},proof),env);
  assert.equal(res.status,200);
  const {id}=await res.json();
  const verdict=await f.handle(inbound({action:'bind-verify',id,code:f.messages[0].code},proof),env);
  assert.equal(verdict.status,409);
  assert.equal(Object.hasOwn(f.admin(),'password'),false);
  assert.equal(f.requests.at(-1).path.endsWith('/account_otp_abandon_binding'),true);
  assert.equal((await verdict.text()).includes('上游'),false);
});

test('发短信和邮件前验证签名、拒绝重放时间和非本号码，旧未迁移账号不发码', async () => {
  const payload={user:fresh,email_data:{email_action_type:'magiclink',token:'012345'}};
  const [raw,headers]=signed(payload);
  assert.equal(verifyAuthWebhook(Buffer.from(raw),new Headers(headers),secret,now),true);
  assert.equal(verifyAuthWebhook(Buffer.from(raw+' '),new Headers(headers),secret,now),false);
  assert.equal(verifyAuthWebhook(Buffer.from(raw),new Headers(headers),secret,now+301000),false);
  const f=fixture();
  const hook=(handler,bundle)=>handler(new Request('https://fixture.example.test/hook',{method:'POST',headers:bundle[1],body:bundle[0]}),env);
  assert.equal((await hook(f.emailHook,[raw,{}])).status,401);
  assert.equal((await hook(f.emailHook,signed({...payload,user:old}))).status,403);
  assert.equal((await hook(f.emailHook,[raw,headers])).status,200);
  const sms={user:{...fresh,phone:'8613900000001'},sms:{phone:'8613900000009',otp:'012345'}};
  assert.equal((await hook(f.smsHook,signed(sms))).status,403);
  assert.equal((await hook(f.smsHook,signed({...sms,sms:{...sms.sms,phone:'8613900000001'}}))).status,200);
  assert.deepEqual(f.messages.map(row=>row.channel),['email','phone']);
  assert.equal(f.requests.filter(row=>row.path.endsWith('/account_otp_charge')).length,2);
});

test('阿里云发送参数签名稳定，验证码不会出现在请求地址', () => {
  const input={host:'dysmsapi.aliyuncs.com',action:'SendSms',version:'2017-05-25', key:'fixture',secret:'secret',
    fields:{TemplateParam:'{"code":"012345"}',SignName:'依 门'},now:new Date('2026-11-02T00:00:00Z'),nonce:'fixture'};
  const [url,req]=aliyunRequest(input);
  assert.equal(url,'https://dysmsapi.aliyuncs.com/');
  assert.match(req.body,/SignName=%E4%BE%9D%20%E9%97%A8/);
  assert.match(req.headers.Authorization,/ACS3-HMAC-SHA256 Credential=fixture,.*Signature=[0-9a-f]{64}$/);
  assert.equal(req.headers.Authorization,aliyunRequest(input)[1].headers.Authorization);
});
