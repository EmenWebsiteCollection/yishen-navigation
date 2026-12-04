import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { isOtpCode, maskOtpContact, normalizeOtpContact, otpInvalid, otpSent, otpUnavailable, recordOtpOutcome } from '../../shared/account-otp.js';
import { deliverAccountCode, deliveryConfigured, verifyAuthWebhook } from '../lib/account-delivery.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const proofTime = 10 * 60;
const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const respond = (data, status = 200) => new Response(JSON.stringify(data), {status, headers});
const skip = () => new Problem(503,otpUnavailable);
const tooOften = () => new Problem(429,'发码太频繁，请稍后再试。');
const unknown = () => new Problem(400,otpInvalid);
const stateError = () => new Problem(409,'联系方式已绑定或账号状态已变化，请重新登录后再试。');
const hmac = (secret, parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
const isChannel = value => value === 'email' || value === 'phone';

function baseFor(env) {
  const url = new URL(env.SUPABASE_URL);
  if (url.protocol !== 'https:' || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_ANON_KEY) throw skip();
  return url.origin;
}

function database(env, http) {
  const base = baseFor(env);
  const admin = env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    async rpc(name, data = {}) {
      const response = await http(base + '/rest/v1/rpc/' + name, {
        method:'POST', headers:{apikey:admin,Authorization:'Bearer '+admin,'Content-Type':'application/json'},
        body:JSON.stringify(data), redirect:'error', signal:AbortSignal.timeout(3500),
      });
      if (!response.ok) throw skip();
      return response.status === 204 ? null : await response.json();
    },
    async auth(path, {token, body, method = 'POST', privileged = false, forwarded} = {}) {
      const key = privileged ? admin : forwarded ? env.ACCOUNT_OTP_AUTH_PROXY_KEY : env.SUPABASE_ANON_KEY;
      const authHeaders = {apikey:key,Authorization:'Bearer '+(token || key),'Content-Type':'application/json'};
      if (forwarded) {
        authHeaders['Sb-Forwarded-For'] = forwarded;
        if (key.startsWith('sb_secret_')) delete authHeaders.Authorization;
      }
      return http(base+'/auth/v1/'+path, {
        method,headers:authHeaders,body:body === undefined ? undefined : JSON.stringify(body),
        redirect:'error',signal:AbortSignal.timeout(path === 'otp' ? 9500 : 4500),
      });
    },
  };
}

const marker = user => {
  const value = user.app_metadata?.yimen_verified_contacts;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
};
function legacyUser(user, settings) {
  return Date.parse(user.created_at) < Date.parse(settings.cutover) && !marker(user);
}
function verifiedContact(user, settings, channel) {
  if (legacyUser(user,settings)) return '';
  const actual = normalizeOtpContact(channel,user[channel]);
  if (!actual || !user[channel+'_confirmed_at']) return '';
  if (Date.parse(user.created_at) < Date.parse(settings.cutover) && marker(user)?.[channel] !== actual) return '';
  return actual;
}
function clockProof(token, user, settings, now, required) {
  // 仅解析已交给 Supabase /user 验过的 Bearer，不能用浏览器传来的账号编号。
  let info;
  try { info = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); }
  catch { throw new Problem(401,'请重新登录后再试。'); }
  if (info.sub !== user.id || !uuid.test(info.session_id || '')) throw new Problem(401,'请重新登录后再试。');
  if (required) {
    const allowed = legacyUser(user,settings) ? ['password'] : ['otp','magiclink','email/signup','sms'];
    const recent = Array.isArray(info.amr) && info.amr.some(({method,timestamp}) =>
      allowed.includes(method) && Number.isInteger(timestamp) && timestamp <= now/1000+5 && timestamp >= now/1000-proofTime);
    if (!recent) throw new Problem(401,'请先用原密码或目前还能收到的验证码重新验证身份。');
  }
  return info.session_id;
}

async function readBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 48_000 || !request.body) throw new Problem(400,'请求内容不正确。');
  const reader = request.body.getReader();
  const pieces = [];
  let size = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 48_000) { await reader.cancel(); throw new Problem(400,'请求内容不正确。'); }
    pieces.push(value);
  }
  return Buffer.concat(pieces,size);
}
function readJson(raw) {
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new Problem(400,'请求内容不正确。'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Problem(400,'请求内容不正确。');
  return body;
}

function available(env, channel) {
  return isChannel(channel) && env[channel === 'phone' ? 'ACCOUNT_OTP_SMS_ENABLED' : 'ACCOUNT_OTP_EMAIL_ENABLED'] === '1'
    && deliveryConfigured(env,channel);
}

async function chargeSend(db, env, channel, contact, extraBucket, extraSeconds = 600) {
  const hash = hmac(env.ACCOUNT_OTP_HMAC_SECRET,[channel,contact]);
  const max = channel === 'phone' ? 300 : 2000;
  const p_keys = ['delivery:'+channel, 'hour:'+hash, 'minute:'+hash];
  const p_limits = [max,5,1];
  const p_for_seconds = [86400,3600,60];
  if (extraBucket) {
    p_keys.push(extraBucket);
    p_limits.push(1);
    p_for_seconds.push(extraSeconds);
  }
  return db.rpc('account_otp_charge',{p_keys,p_limits,p_for_seconds});
}

function safeHandler(handler, write) {
  return async (request,env,ctx) => {
    let scope, response;
    const track=(operation,channel)=>{scope={operation,channel};};
    try { response=await handler(request,env,ctx,track); }
    catch (error) {
      response=error instanceof Problem ? respond({error:error.message},error.status) : respond({error:otpUnavailable},503);
    }
    if (scope) recordOtpOutcome(env,scope.operation,scope.channel,response.status,write);
    return response;
  };
}

export function makeAccountOtp({http = fetch, send = deliverAccountCode, now = Date.now, observe} = {}) {
  async function loadSettings(db, env) {
    if (env.ACCOUNT_OTP_ENABLED !== '1' || !env.ACCOUNT_OTP_HMAC_SECRET || env.ACCOUNT_OTP_HMAC_SECRET.length < 32) throw skip();
    const settings = await db.rpc('account_otp_settings');
    if (!settings?.cutover) throw skip();
    return settings;
  }

  const handle = safeHandler(async (request, env, ctx, track) => {
    if (request.method !== 'POST') throw new Problem(405,'请求方式不正确。');
    const body = readJson(await readBody(request));
    if (body.action==='send') track('send-request',body.channel);
    if (body.action==='bind-send') track('binding-delivery',body.channel);
    if (body.action==='bind-verify') track('binding-verification');
    const db = database(env,http);
    const settings = await loadSettings(db,env);
    if (body.action === 'send') {
      const channel = body.channel;
      const contact = normalizeOtpContact(channel,body.contact);
      if (!contact || !['login','register'].includes(body.mode)) throw new Problem(400,'请检查手机号或邮箱格式。');
      if (!available(env,channel)) throw skip();
      if (body.mode === 'register' && !settings.signups) throw new Problem(503,'暂时停止新注册，已有账号仍可登录。');
      const ip = request.headers.get('CF-Connecting-IP');
      const key = hmac(env.ACCOUNT_OTP_HMAC_SECRET,['ip',ip || 'unavailable']);
      const allowed = await db.rpc('account_otp_charge',{
        p_keys:['ip:'+key],p_limits:[12],p_for_seconds:[300],
      });
      if (!allowed) throw tooOften();
      // 异步发送：是否注册、服务商耗时等不改变浏览器请求的状态码、正文或等待时间。
      const task = db.auth('otp',{body:{[channel]:contact,create_user:body.mode === 'register',
        ...(channel === 'phone' ? {channel:'sms'} : {})},
        forwarded:ip && env.ACCOUNT_OTP_AUTH_PROXY_KEY?.startsWith('sb_secret_') ? ip : undefined})
        .then(response=>recordOtpOutcome(env,'hosted-send',channel,response.status,observe))
        .catch(()=>recordOtpOutcome(env,'hosted-send',channel,503,observe));
      if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(task);
      else await task; // 本机测试不需要云端执行上下文。
      return respond({message:otpSent});
    }

    const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.get('Authorization') || '')?.[1];
    if (!token) throw new Problem(401,'请先登录。');
    const auth = await db.auth('user',{method:'GET',token});
    if (!auth.ok) throw new Problem(auth.status >= 500 ? 503 : 401,'请重新登录后再试。');
    const user = await auth.json();
    if (!uuid.test(user.id || '') || user.is_anonymous || Number.isNaN(Date.parse(user.created_at))) throw new Problem(401,'请先登录正式账号。');

    const session = clockProof(token,user,settings,now(),body.action === 'bind-send');
    const legacy = legacyUser(user,settings);
    if (body.action === 'status') {
      const hints = Date.parse(user.created_at) < Date.parse(settings.cutover)
        ? await db.rpc('account_otp_hints',{p_user:user.id}) : {};
      const contacts = Object.fromEntries(['phone','email'].map(channel => [channel,{
        bound: Boolean(verifiedContact(user,settings,channel)),
        masked: maskOtpContact(channel,verifiedContact(user,settings,channel)),
        hint: maskOtpContact(channel,hints[channel]),
        enabled: available(env,channel),
      }]));
      return respond({legacy,legacyLogin:legacy && user.email?.endsWith('@nav.local') ? user.email.slice(0,-10) : '',contacts});
    }

    if (body.action === 'bind-send') {
      const {channel} = body;
      const contact = normalizeOtpContact(channel,body.contact);
      if (!contact) throw new Problem(400,'请检查要绑定的手机号或邮箱。');
      if (!available(env,channel)) throw skip();
      if (verifiedContact(user,settings,channel) === contact) throw new Problem(400,'这项联系方式已经验证，无需再次绑定。');
      const id = randomUUID(), code = String(randomInt(0,1000000)).padStart(6,'0');
      const allowed = await chargeSend(db,env,channel,contact,'bind-user:'+hmac(env.ACCOUNT_OTP_HMAC_SECRET,[user.id]),60);
      if (!allowed) throw tooOften();
      const digest = hmac(env.ACCOUNT_OTP_HMAC_SECRET,[id,user.id,session,code]);
      const pending = await db.rpc('account_otp_begin_binding',{
        p_id:id,p_user:user.id,p_session:session,p_channel:channel,p_contact:contact,p_digest:digest,
      });
      if (!pending) throw stateError();
      await send(env,channel,contact,code,true,http);
      return respond({id,message:otpSent});
    }

    if (body.action !== 'bind-verify') throw new Problem(400,'请求操作不正确。');
    if (!uuid.test(body.id || '') || !isOtpCode(body.code)) throw unknown();
    // 证明来自同一账号、同一会话。首次换绑成功后，旧密码会话只能拿到该记录的结果。
    let canApply = true;
    try { clockProof(token,user,settings,now(),true); } catch { canApply = false; }
    const pending = await db.rpc('account_otp_verify_binding',{
      p_id:body.id,p_user:user.id,p_session:session,
      p_digest:hmac(env.ACCOUNT_OTP_HMAC_SECRET,[body.id,user.id,session,body.code]),p_allow_apply:canApply,
    });
    if (!pending) {
      if (!canApply) throw new Problem(401,'验证已过期，请重新开始绑定。');
      throw unknown();
    }
    if (pending.applied) return respond({bound:true});
    if (!canApply) throw new Problem(401,'验证已过期，请重新开始绑定。');
    const {channel,contact} = pending;
    track('binding-verification',channel);
    if (normalizeOtpContact(channel,contact) !== contact) throw skip();
    const metadata = {
      yimen_binding_id:body.id,
      yimen_verified_contacts:{...marker(user),[channel]:contact},
    };
    const write = await db.auth('admin/users/'+user.id,{privileged:true,method:'PUT',body:{
      [channel]:contact,[channel === 'email' ? 'email_confirm' : 'phone_confirm']:true,
      app_metadata:metadata,
      ...(legacy ? {password:randomBytes(24).toString('base64url')+'@Aa9!'} : {}),
    }});
    if (!write.ok) {
      if ([400,409,422].includes(write.status)) {
        await db.rpc('account_otp_abandon_binding',{p_id:body.id,p_user:user.id,p_session:session});
        throw stateError();
      }
      throw skip();
    }
    return respond({bound:true});
  },observe);

  const hook = (channel) => safeHandler(async (request,env,_ctx,track) => {
    if (request.method !== 'POST') throw new Problem(405,'请求方式不正确。');
    const raw = await readBody(request);
    const key = channel === 'phone' ? env.SUPABASE_SEND_SMS_HOOK_SECRET : env.SUPABASE_SEND_EMAIL_HOOK_SECRET;
    if (!verifyAuthWebhook(raw,request.headers,key,now())) throw new Problem(401,'请求验证失败。');
    track('hosted-delivery',channel);
    const payload = readJson(raw);
    const db = database(env,http);
    const settings = await loadSettings(db,env);
    const user = payload.user;
    const info = channel === 'phone' ? payload.sms : payload.email_data;
    const contact = normalizeOtpContact(channel,user?.[channel]);
    const code = info?.otp || info?.token;
    // 短信的数据必须指向当前号码；变更码不能作为普通登录码发出。
    // 数据库还有一道独立拦截，防止直接调用 Auth 修改联系方式。
    if (!available(env,channel) || !contact || !isOtpCode(code) || !uuid.test(user?.id || '')
      || Number.isNaN(Date.parse(user.created_at)) || legacyUser(user,settings)
      || (Date.parse(user.created_at) < Date.parse(settings.cutover) && verifiedContact(user,settings,channel) !== contact)
      || (channel === 'phone' && (normalizeOtpContact(channel,info?.phone) !== contact))
      || (channel === 'email' && !['signup','magiclink','email'].includes(info?.email_action_type))) {
      throw new Problem(403,'此请求不可发送验证码。');
    }
    const eventId = request.headers.get('webhook-id');
    if (!await chargeSend(db,env,channel,contact,'hook:'+hmac(env.ACCOUNT_OTP_HMAC_SECRET,[channel,eventId]))) throw tooOften();
    await send(env,channel,contact,code,false,http);
    return new Response(null,{status:200,headers:{'Cache-Control':'no-store'}});
  },observe);

  return {handle, emailHook:hook('email'), smsHook:hook('phone')};
}

const accountOtp = makeAccountOtp();
export default accountOtp;
