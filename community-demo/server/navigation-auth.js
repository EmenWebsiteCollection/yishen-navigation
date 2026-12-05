import { Problem, textField } from "./storage.js";
import { isOtpCode, legacyLoginEmail, normalizeOtpContact, otpInvalid, otpUnavailable, otpVerificationFailure,
  recordOtpOutcome } from "../../shared/account-otp.js";
import {
  fetchWithDeadline,
  readJsonWithDeadline,
  resolveTimeoutMs,
  UPSTREAM_TIMEOUTS,
} from "./upstream-fetch.js";

const AUTH_TIMEOUT_MESSAGE = "依门账号服务响应超时，请稍后重试。";
const AUTH_UNAVAILABLE_MESSAGE = "依门账号服务暂时不可用，请稍后重试。";

export function navigationOtpUrl(env) {
  try {
    const url=new URL(env.COMMUNITY_ACCOUNT_OTP_URL);
    return url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash ? url.href : "";
  } catch { return ""; }
}

export async function verifyNavigationOtp(env,data,{ signal, fetchImpl } = {}) {
  const {channel,code}=data;
  try {
    if (!navigationOtpUrl(env)) throw new Problem(503,otpUnavailable);
    const contact=normalizeOtpContact(channel,data.contact);
    if (!contact || !isOtpCode(code)) throw new Problem(400,otpInvalid);
    const { response, deadline } = await authRequest(env,"verify",{
      method:"POST",
      body:{ [channel]:contact,token:code,type:channel==="phone"?"sms":"email" },
      signal,
      fetchImpl,
    });
    try {
      // 失败原因要读上游正文里的 error_code，读取同样受 deadline 约束；限频与 5xx 不读正文。
      if (!response.ok) {
        const result=response.status===429 || response.status>=500 ? null
          : await readJsonWithDeadline(response,deadline,{
              timeoutMessage:AUTH_TIMEOUT_MESSAGE,
              unavailableMessage:otpUnavailable,
            }).catch(()=>null);
        const failure=otpVerificationFailure(response.status,result?.error_code);
        throw new Problem(failure.status,failure.message);
      }
      const session=await readJsonWithDeadline(response,deadline,{
        timeoutMessage:AUTH_TIMEOUT_MESSAGE,
        unavailableMessage:otpUnavailable,
      });
      if (session.user?.is_anonymous) throw new Problem(400,otpInvalid);
      const cookies=cookiesFor(session);
      recordOtpOutcome(env,"hosted-verification",channel,200);
      return cookies;
    } finally {
      deadline.cleanup();
    }
  } catch (error) {
    const problem=error instanceof Problem ? error : new Problem(503,otpUnavailable);
    // 上游超时(504)、调用方取消(499)、服务不可用(503)按实际状态记录，不压平成同一种失败。
    recordOtpOutcome(env,"hosted-verification",channel,problem.status);
    throw problem;
  }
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

function authRequest(env,path,{method="GET",token,body,timeoutMs,signal,fetchImpl} = {}) {
  const url = new URL("/auth/v1/"+path,env.SUPABASE_URL);
  if (url.protocol !== "https:" || !env.SUPABASE_ANON_KEY) throw new Problem(503,"依门账号服务尚未配置。");
  const headers = {apikey:env.SUPABASE_ANON_KEY};
  if (token) headers.Authorization = "Bearer "+token;
  if (body) headers["Content-Type"] = "application/json";
  const resolvedTimeout = timeoutMs ?? resolveTimeoutMs(env,"COMMUNITY_AUTH_TIMEOUT_MS",UPSTREAM_TIMEOUTS.auth);
  return fetchWithDeadline(url,{
    method,
    headers,
    body:body ? JSON.stringify(body) : undefined,
    timeoutMs:resolvedTimeout,
    callerSignal:signal,
    fetchImpl,
    timeoutMessage:AUTH_TIMEOUT_MESSAGE,
    unavailableMessage:AUTH_UNAVAILABLE_MESSAGE,
  });
}

function cookiesFor(data) {
  if (!data || !data.access_token || !data.refresh_token || !data.user?.id || !Number.isFinite(data.expires_in)) {
    throw new Problem(503,"依门账号服务暂时无法建立会话。");
  }
  return [cookie(accessCookie,data.access_token,Math.min(data.expires_in,86400)),
    cookie(refreshCookie,data.refresh_token,sessionDays)];
}

export async function signInWithNavigation(env,data,{ signal, fetchImpl } = {}) {
  const account = textField(data,"account",254);
  const password = data.password;
  if (typeof password !== "string" || !password || password.length > 512) {
    throw new Problem(400,"请填写依门账号和密码。");
  }
  const email = legacyLoginEmail(account);
  const { response, deadline } = await authRequest(env,"token?grant_type=password",{
    method:"POST",
    body:{email,password},
    signal,
    fetchImpl,
  });
  try {
    if ([400,401,403].includes(response.status)) throw new Problem(401,"账号或密码不正确，请重新填写。");
    if (response.status === 429) throw new Problem(429,"登录尝试较多，请稍后再试。");
    if (!response.ok) throw new Problem(503,"依门账号服务暂时不可用。");
    const session = await readJsonWithDeadline(response,deadline,{
      timeoutMessage:AUTH_TIMEOUT_MESSAGE,
      unavailableMessage:"依门账号服务暂时不可用。",
    });
    return cookiesFor(session);
  } finally {
    deadline.cleanup();
  }
}

export async function navigationSession(request,env,refresh,{ fetchImpl } = {}) {
  const signal = request?.signal ?? null;
  const access = readCookie(request,accessCookie);
  if (access) {
    const { response, deadline } = await authRequest(env,"user",{token:access,signal,fetchImpl});
    try {
      if (response.ok) {
        const user = await readJsonWithDeadline(response,deadline,{
          timeoutMessage:AUTH_TIMEOUT_MESSAGE,
          unavailableMessage:"依门账号验证暂时不可用。",
        });
        return {user,cookies:[]};
      }
      if (![401,403].includes(response.status)) throw new Problem(503,"依门账号验证暂时不可用。");
    } finally {
      deadline.cleanup();
    }
  }
  const refreshToken = refresh && readCookie(request,refreshCookie);
  if (!refreshToken) return {user:null,cookies:access && refresh ? clear : []};
  const { response, deadline } = await authRequest(env,"token?grant_type=refresh_token",{
    method:"POST",
    body:{refresh_token:refreshToken},
    signal,
    fetchImpl,
  });
  try {
    if ([400,401,403].includes(response.status)) return {user:null,cookies:clear};
    if (!response.ok) throw new Problem(503,"依门账号验证暂时不可用。");
    const session = await readJsonWithDeadline(response,deadline,{
      timeoutMessage:AUTH_TIMEOUT_MESSAGE,
      unavailableMessage:"依门账号验证暂时不可用。",
    });
    return {user:session.user,cookies:cookiesFor(session)};
  } finally {
    deadline.cleanup();
  }
}

export async function signOutOfNavigation(request,env,{ fetchImpl } = {}) {
  const access = readCookie(request,accessCookie);
  if (access) {
    try {
      const { deadline } = await authRequest(env,"logout?scope=local",{
        method:"POST",
        token:access,
        timeoutMs:resolveTimeoutMs(env,"COMMUNITY_AUTH_LOGOUT_TIMEOUT_MS",UPSTREAM_TIMEOUTS.authLogout),
        signal:request?.signal ?? null,
        fetchImpl,
      });
      deadline.cleanup();
    } catch {
      // 退出登录时上游撤销失败或超时不阻断本地会话清理
    }
  }
  return clear;
}

export function withNavigationCookies(response,cookies) {
  for (const value of cookies) response.headers.append("Set-Cookie",value);
  return response;
}
