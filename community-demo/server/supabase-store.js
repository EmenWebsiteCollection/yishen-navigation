import { Problem } from "./storage.js";
import { resolveDeadlineMs, UPSTREAM_DEADLINES_MS, upstreamFetch } from "./upstream.js";

const bucket = "yimen-community-private";

export function createSupabaseObjectStore(env,directory) {
  function buildRequest(path,options = {}) {
    const url = new URL("/storage/v1/object/"+path,env.SUPABASE_URL);
    const key = env.COMMUNITY_STORAGE_SERVICE_KEY;
    if (url.protocol !== "https:" || !key) throw new Problem(503,"社区文件存储尚未配置。");
    return {
      url,
      options:{...options,headers:{apikey:key,Authorization:"Bearer "+key,...options.headers}},
    };
  }

  function objectPath(key) { return directory+"/"+encodeURIComponent(key); }

  return {
    async put(key,bytes,{signal} = {}) {
      const {url,options} = buildRequest(bucket+"/"+objectPath(key),{
        method:"POST",headers:{"Content-Type":"application/octet-stream"},body:bytes,
      });
      const {response} = await upstreamFetch(url,options,{
        timeoutMs:resolveDeadlineMs(env.COMMUNITY_STORAGE_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.storageWrite),
        signal,
        readMode:"none",
        timeoutMessage:"文件保存超时，若不确定是否成功请刷新确认后重试。",
        canceledMessage:"文件上传已取消。",
        unavailableMessage:"文件暂时无法保存，请重试。",
      });
      if (!response.ok) throw new Problem(503,"文件暂时无法保存，请重试。");
    },
    async get(key,{signal} = {}) {
      const {url,options} = buildRequest("authenticated/"+bucket+"/"+objectPath(key));
      const {response,bytes} = await upstreamFetch(url,options,{
        timeoutMs:resolveDeadlineMs(env.COMMUNITY_STORAGE_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.storageRead),
        signal,
        readMode:"bytes",
        timeoutMessage:"文件读取超时，请稍后重试。",
        canceledMessage:"文件下载已取消。",
        unavailableMessage:"文件暂时无法读取，请重试。",
      });
      if (response.ok) return {body:bytes};
      if (response.status === 404) return null;
      if (response.status === 400) {
        let data = {};
        try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { data = {}; }
        if (String(data.statusCode) === "404" || data.code === "NoSuchKey") return null;
      }
      throw new Problem(503,"文件暂时无法读取，请重试。");
    },
    async delete(key,{signal} = {}) {
      const {url,options} = buildRequest(bucket,{
        method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefixes:[objectPath(key)]}),
      });
      const {response} = await upstreamFetch(url,options,{
        timeoutMs:resolveDeadlineMs(env.COMMUNITY_STORAGE_TIMEOUT_MS,UPSTREAM_DEADLINES_MS.storageDelete),
        signal,
        readMode:"none",
        timeoutMessage:"文件移除超时，请稍后重试。",
        canceledMessage:"文件移除已取消。",
        unavailableMessage:"文件暂时无法移除。",
      });
      if (!response.ok && response.status !== 404) throw new Problem(503,"文件暂时无法移除。");
    },
  };
}
