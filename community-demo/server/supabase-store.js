import { Problem } from "./storage.js";
import {
  fetchWithDeadline,
  readJsonWithDeadline,
  resolveTimeoutMs,
  UPSTREAM_TIMEOUTS,
} from "./upstream-fetch.js";

const bucket = "yimen-community-private";
const STORAGE_TIMEOUT_MESSAGE = "文件服务响应超时，请稍后重试。";

export function createSupabaseObjectStore(env,directory,{ fetchImpl } = {}) {
  function request(path,options = {}) {
    const url = new URL("/storage/v1/object/"+path,env.SUPABASE_URL);
    const key = env.COMMUNITY_STORAGE_SERVICE_KEY;
    if (url.protocol !== "https:" || !key) throw new Problem(503,"社区文件存储尚未配置。");
    const { timeoutMs, signal, unavailableMessage, ...rest } = options;
    return fetchWithDeadline(url,{
      ...rest,
      headers:{apikey:key,Authorization:"Bearer "+key,...rest.headers},
      timeoutMs,
      callerSignal:signal,
      fetchImpl,
      timeoutMessage:STORAGE_TIMEOUT_MESSAGE,
      unavailableMessage:unavailableMessage || "文件服务暂时不可用，请稍后重试。",
    });
  }

  function objectPath(key) { return directory+"/"+encodeURIComponent(key); }

  return {
    async put(key,bytes,{ signal } = {}) {
      const { response: result, deadline } = await request(bucket+"/"+objectPath(key),{
        method:"POST",
        headers:{"Content-Type":"application/octet-stream"},
        body:bytes,
        timeoutMs:resolveTimeoutMs(env,"COMMUNITY_STORAGE_WRITE_TIMEOUT_MS",UPSTREAM_TIMEOUTS.storageWrite),
        signal,
        unavailableMessage:"文件暂时无法保存，请重试。",
      });
      try {
        if (!result.ok) throw new Problem(503,"文件暂时无法保存，请重试。");
      } finally {
        deadline.cleanup();
      }
    },
    async get(key,{ signal } = {}) {
      const { response: result, deadline } = await request("authenticated/"+bucket+"/"+objectPath(key),{
        timeoutMs:resolveTimeoutMs(env,"COMMUNITY_STORAGE_READ_TIMEOUT_MS",UPSTREAM_TIMEOUTS.storageRead),
        signal,
        unavailableMessage:"文件暂时无法读取，请重试。",
      });
      if (result.ok) {
        deadline.cleanup();
        return {body:result.body};
      }
      try {
        if (result.status === 404) return null;
        if (result.status === 400) {
          const data = await readJsonWithDeadline(result,deadline,{
            timeoutMessage:STORAGE_TIMEOUT_MESSAGE,
            unavailableMessage:"文件暂时无法读取，请重试。",
          }).catch(() => ({}));
          if (String(data.statusCode) === "404" || data.code === "NoSuchKey") return null;
        }
        throw new Problem(503,"文件暂时无法读取，请重试。");
      } finally {
        deadline.cleanup();
      }
    },
    async delete(key,{ signal } = {}) {
      const { response: result, deadline } = await request(bucket,{
        method:"DELETE",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({prefixes:[objectPath(key)]}),
        timeoutMs:resolveTimeoutMs(env,"COMMUNITY_STORAGE_DELETE_TIMEOUT_MS",UPSTREAM_TIMEOUTS.storageDelete),
        signal,
        unavailableMessage:"文件暂时无法移除。",
      });
      try {
        if (!result.ok && result.status !== 404) throw new Problem(503,"文件暂时无法移除。");
      } finally {
        deadline.cleanup();
      }
    },
  };
}
