import { createClient } from '@supabase/supabase-js';
import { isOtpCode, legacyLoginEmail, normalizeOtpContact, otpInvalid, otpUnavailable, otpVerificationFailure } from '../../shared/account-otp.js';
import { functionUrl } from './functionsBase.js';
import { supabase, supabaseUrl, supabaseAnonKey, isMockSupabase } from './supabase.js';

export const accountOtpEnabled = import.meta.env.VITE_ACCOUNT_OTP_ENABLED === '1';

async function call(data, token) {
  let response;
  try {
    response = await fetch(functionUrl('account-otp'), {
      method:'POST', headers:{'Content-Type':'application/json', ...(token ? {Authorization:'Bearer '+token} : {})},
      body:JSON.stringify(data),
    });
  } catch { throw new Error(otpUnavailable); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || otpUnavailable);
  return result;
}

export const sendAccountOtp = (channel, contact, mode = 'login') => call({action:'send',channel,contact,mode});

async function verify(client, channel, raw, code) {
  const contact = normalizeOtpContact(channel,raw);
  if (!contact || !isOtpCode(code)) throw new Error(otpInvalid);
  let result;
  try {
    result=await client.auth.verifyOtp({[channel]:contact,token:code,type:channel === 'email' ? 'email' : 'sms'});
  } catch { throw new Error(otpUnavailable); }
  const {data,error}=result;
  if (error || !data?.session || data.user?.is_anonymous) {
    if (error) throw new Error(otpVerificationFailure(error.status,error.code).message);
    throw new Error(otpInvalid);
  }
  return data;
}

export const verifyAccountOtp = (...args) => verify(supabase,...args);

const proofClient = () => (isMockSupabase ? supabase : createClient(supabaseUrl,supabaseAnonKey,{
  auth:{storageKey:'ym-otp-check',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
}));

export async function proveExistingOtp(userId, ...args) {
  const result = await verify(proofClient(),...args);
  if (result.user?.id !== userId) throw new Error('请用当前账号已绑定的方式验证。');
  return result.session.access_token;
}

export async function proveLegacyPassword(userId, username, password) {
  const account = legacyLoginEmail(username);
  if (!account || !password) throw new Error('请填写原用户名和密码。');
  const {data,error} = await proofClient().auth.signInWithPassword({email:account,password});
  if (error || !data?.session || data.user?.id !== userId) throw new Error('用户名或密码不正确，请使用当前账号重新验证。');
  return data.session.access_token;
}

export async function readAccountSecurity() {
  const {data,error} = await supabase.auth.getSession();
  if (error || !data.session) throw new Error('请先登录。');
  return call({action:'status'},data.session.access_token);
}

export const beginBindOtp = (channel, contact, token) => call({action:'bind-send',channel,contact},token);
export const finishBindOtp = (id, code, token) => call({action:'bind-verify',id,code},token);

export async function finishAccountChange() {
  // 换绑后的 Auth 用户字段必须重新读取。已退休的旧密码会话按后台规则不再刷新。
  await supabase.auth.signOut({scope:'local'});
}
