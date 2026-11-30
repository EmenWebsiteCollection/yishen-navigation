import { Problem, textField } from "./storage.js";
import {isOtpCode, legacyLoginEmail, normalizeOtpContact, otpInvalid, otpUnavailable} from "../../shared/account-otp.js";

export function navigationOtpUrl(env) {
  try {
    const url=new URL(env.COMMUNITY_ACCOUNT_OTP_URL);
    return url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash ? url.href : "";
  } catch { return ""; }
}

export async function verifyNavigationOtp(env,data) {
  if (!navigationOtpUrl(env)) throw new Problem(503,otpUnavailable);
  const {channel,code}=data;
  const contact=normalizeOtpContact(channel,data.contact);
  if (!contact || !isOtpCode(code)) throw new Problem(400,otpInvalid);
  const response=await authRequest(env,"verify",{method:"POST",body:{
    [channel]:contact,token:code,type:channel==="phone"?"sms":"email",
  }});
  if (response.status===429) throw new Problem(429,"验证次数过多，请稍后再试。");
  if (!response.ok) throw new Problem(response.status>=500?503:400,response.status>=500?otpUnavailable:otpInvalid);
  const session=await response.json();
  if (session.user?.is_anonymous) throw new Problem(400,otpInvalid);
  return cookiesFor(session);
}

const accessCookie = "__Host-yimen-access";
const refreshCookie = "__Host-yimen-refresh";
const sessionDays = 30 * 86400;

function readCookie(request,name) {
  const cookie = request.headers.get("Cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(name+"="));
  if (!cookie) return "";
  try { return decodeURIComponent(cookie.slice(name.length+1)); } catch { return ""; }
}

function cookie(name,value,seconds) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
}

const clear = [cookie(accessCookie,"",0),cookie(refreshCookie,"",0)];

function authRequest(env,path,{method="GET",token,body} = {}) {
  const url = new URL("/auth/v1/"+path,env.SUPABASE_URL);
  if (url.protocol !== "https:" || !env.SUPABASE_ANON_KEY) throw new Problem(503,"依门账号服务尚未配置。");
  const headers = {apikey:env.SUPABASE_ANON_KEY};
  if (token) headers.Authorization = "Bearer "+token;
  if (body) headers["Content-Type"] = "application/json";
  return fetch(url,{method,headers,body:body ? JSON.stringify(body) : undefined});
}

function cookiesFor(data) {
  if (!data.access_token || !data.refresh_token || !data.user?.id || !Number.isFinite(data.expires_in)) {
    throw new Problem(503,"依门账号服务暂时无法建立会话。");
  }
  return [cookie(accessCookie,data.access_token,Math.min(data.expires_in,86400)),
    cookie(refreshCookie,data.refresh_token,sessionDays)];
}

export async function signInWithNavigation(env,data) {
  const account = textField(data,"account",254);
  const password = data.password;
  if (typeof password !== "string" || !password || password.length > 512) {
    throw new Problem(400,"请填写依门账号和密码。");
  }
  const email = legacyLoginEmail(account);
  const response = await authRequest(env,"token?grant_type=password",{method:"POST",body:{email,password}});
  if ([400,401,403].includes(response.status)) throw new Problem(401,"账号或密码不正确，请重新填写。");
  if (response.status === 429) throw new Problem(429,"登录尝试较多，请稍后再试。");
  if (!response.ok) throw new Problem(503,"依门账号服务暂时不可用。");
  return cookiesFor(await response.json());
}

export async function navigationSession(request,env,refresh) {
  const access = readCookie(request,accessCookie);
  if (access) {
    const response = await authRequest(env,"user",{token:access});
    if (response.ok) return {user:await response.json(),cookies:[]};
    if (![401,403].includes(response.status)) throw new Problem(503,"依门账号验证暂时不可用。");
  }
  const refreshToken = refresh && readCookie(request,refreshCookie);
  if (!refreshToken) return {user:null,cookies:access && refresh ? clear : []};
  const response = await authRequest(env,"token?grant_type=refresh_token",
    {method:"POST",body:{refresh_token:refreshToken}});
  if ([400,401,403].includes(response.status)) return {user:null,cookies:clear};
  if (!response.ok) throw new Problem(503,"依门账号验证暂时不可用。");
  const session = await response.json();
  return {user:session.user,cookies:cookiesFor(session)};
}

export async function signOutOfNavigation(request,env) {
  const access = readCookie(request,accessCookie);
  if (access) await authRequest(env,"logout?scope=local",{method:"POST",token:access}).catch(() => {});
  return clear;
}

export function withNavigationCookies(response,cookies) {
  for (const value of cookies) response.headers.append("Set-Cookie",value);
  return response;
}
