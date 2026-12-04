import { Problem, textField } from "./storage.js";
import { resolveDeadlineMs, UPSTREAM_DEADLINES_MS, upstreamFetch } from "./upstream.js";
import {isOtpCode, legacyLoginEmail, normalizeOtpContact, otpInvalid, otpUnavailable} from "../../shared/account-otp.js";

export function navigationOtpUrl(env) {
  try {
    const url=new URL(env.COMMUNITY_ACCOUNT_OTP_URL);
    return url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash ? url.href : "";
  } catch { return ""; }
}

export async function verifyNavigationOtp(env,data,{signal} = {}) {
  if (!navigationOtpUrl(env)) throw new Problem(503,otpUnavailable);
  const {channel,code}=data;
  const contact=normalizeOtpContact(channel,data.contact);
  if (!contact || !isOtpCode(code)) throw new Problem(400,otpInvalid);
  const {response,data:session}=await authJsonRequest(env,"verify",{
    method:"POST",
    body:{[channel]:contact,token:code,type:channel==="phone"?"sms":"email"},
    timeoutMs:resolveDeadlineMs(env.COMMUNITY_AUTH_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.authMutate),
    signal,
    timeoutMessage:"依门验证码校验超时，请稍后重试。",
    unavailableMessage:otpUnavailable,
  });
  if (response.status===429) throw new Problem(429,"验证次数过多，请稍后再试。");
  if (!response.ok) throw new Problem(response.status>=500?503:400,response.status>=500?otpUnavailable:otpInvalid);
  if (!session || session.user?.is_anonymous) throw new Problem(400,otpInvalid);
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

function authRequestParams(env,path,{method="GET",token,body} = {}) {
  const url = new URL("/auth/v1/"+path,env.SUPABASE_URL);
  if (url.protocol !== "https:" || !env.SUPABASE_ANON_KEY) throw new Problem(503,"依门账号服务尚未配置。");
  const headers = {apikey:env.SUPABASE_ANON_KEY};
  if (token) headers.Authorization = "Bearer "+token;
  if (body) headers["Content-Type"] = "application/json";
  return {url,options:{method,headers,body:body ? JSON.stringify(body) : undefined}};
}

function authJsonRequest(env,path,{method="GET",token,body,timeoutMs,signal,timeoutMessage,unavailableMessage} = {}) {
  const {url,options} = authRequestParams(env,path,{method,token,body});
  return upstreamFetch(url,options,{
    timeoutMs,
    signal,
    readMode:"json",
    timeoutMessage:timeoutMessage ?? "依门账号服务响应超时，请稍后重试。",
    canceledMessage:"账号验证已取消。",
    unavailableMessage:unavailableMessage ?? "依门账号服务暂时不可用。",
  });
}

function cookiesFor(data) {
  if (!data || !data.access_token || !data.refresh_token || !data.user?.id || !Number.isFinite(data.expires_in)) {
    throw new Problem(503,"依门账号服务暂时无法建立会话。");
  }
  return [cookie(accessCookie,data.access_token,Math.min(data.expires_in,86400)),
    cookie(refreshCookie,data.refresh_token,sessionDays)];
}

export async function signInWithNavigation(env,data,{signal} = {}) {
  const account = textField(data,"account",254);
  const password = data.password;
  if (typeof password !== "string" || !password || password.length > 512) {
    throw new Problem(400,"请填写依门账号和密码。");
  }
  const email = legacyLoginEmail(account);
  const {response,data:session} = await authJsonRequest(env,"token?grant_type=password",{
    method:"POST",
    body:{email,password},
    timeoutMs:resolveDeadlineMs(env.COMMUNITY_AUTH_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.authMutate),
    signal,
    timeoutMessage:"依门账号登录超时，请稍后重试。",
    unavailableMessage:"依门账号服务暂时不可用。",
  });
  if ([400,401,403].includes(response.status)) throw new Problem(401,"账号或密码不正确，请重新填写。");
  if (response.status === 429) throw new Problem(429,"登录尝试较多，请稍后再试。");
  if (!response.ok) throw new Problem(503,"依门账号服务暂时不可用。");
  return cookiesFor(session);
}

export async function navigationSession(request,env,refresh,{signal = request?.signal} = {}) {
  const readTimeout = resolveDeadlineMs(env.COMMUNITY_AUTH_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.authRead);
  const access = readCookie(request,accessCookie);
  if (access) {
    const {response,data:user} = await authJsonRequest(env,"user",{
      token:access,
      timeoutMs:readTimeout,
      signal,
      timeoutMessage:"依门账号验证超时，请稍后重试。",
      unavailableMessage:"依门账号验证暂时不可用。",
    });
    if (response.ok) {
      if (!user?.id) throw new Problem(503,"依门账号验证暂时不可用。");
      return {user,cookies:[]};
    }
    if (![401,403].includes(response.status)) throw new Problem(503,"依门账号验证暂时不可用。");
  }
  const refreshToken = refresh && readCookie(request,refreshCookie);
  if (!refreshToken) return {user:null,cookies:access && refresh ? clear : []};
  const {response,data:session} = await authJsonRequest(env,"token?grant_type=refresh_token",{
    method:"POST",
    body:{refresh_token:refreshToken},
    timeoutMs:resolveDeadlineMs(env.COMMUNITY_AUTH_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.authMutate),
    signal,
    timeoutMessage:"依门账号续期超时，请稍后重试。",
    unavailableMessage:"依门账号验证暂时不可用。",
  });
  if ([400,401,403].includes(response.status)) return {user:null,cookies:clear};
  if (!response.ok) throw new Problem(503,"依门账号验证暂时不可用。");
  return {user:session?.user ?? null,cookies:cookiesFor(session)};
}

export async function signOutOfNavigation(request,env,{signal = request?.signal} = {}) {
  const access = readCookie(request,accessCookie);
  if (access) {
    const {url,options} = authRequestParams(env,"logout?scope=local",{method:"POST",token:access});
    await upstreamFetch(url,options,{
      timeoutMs:resolveDeadlineMs(env.COMMUNITY_AUTH_LOGOUT_TIMEOUT_MS ?? env.COMMUNITY_AUTH_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.authLogout),
      signal,
      readMode:"none",
    }).catch(() => {});
  }
  return clear;
}

export function withNavigationCookies(response,cookies) {
  for (const value of cookies) response.headers.append("Set-Cookie",value);
  return response;
}
