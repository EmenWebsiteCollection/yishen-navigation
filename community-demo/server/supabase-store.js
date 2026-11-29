import { Problem } from "./storage.js";

const bucket = "yimen-community-private";

export function createSupabaseObjectStore(env,directory) {
  function request(path,options = {}) {
    const url = new URL("/storage/v1/object/"+path,env.SUPABASE_URL);
    const key = env.COMMUNITY_STORAGE_SERVICE_KEY;
    if (url.protocol !== "https:" || !key) throw new Problem(503,"社区文件存储尚未配置。");
    return fetch(url,{...options,headers:{apikey:key,Authorization:"Bearer "+key,...options.headers}});
  }

  function objectPath(key) { return directory+"/"+encodeURIComponent(key); }

  return {
    async put(key,bytes) {
      const result = await request(bucket+"/"+objectPath(key),{
        method:"POST",headers:{"Content-Type":"application/octet-stream"},body:bytes,
      });
      if (!result.ok) throw new Problem(503,"文件暂时无法保存，请重试。");
    },
    async get(key) {
      const result = await request("authenticated/"+bucket+"/"+objectPath(key));
      if (result.ok) return {body:result.body};
      if (result.status === 404) return null;
      if (result.status === 400) {
        const data = await result.json().catch(() => ({}));
        if (String(data.statusCode) === "404" || data.code === "NoSuchKey") return null;
      }
      throw new Problem(503,"文件暂时无法读取，请重试。");
    },
    async delete(key) {
      const result = await request(bucket,{
        method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefixes:[objectPath(key)]}),
      });
      if (!result.ok && result.status !== 404) throw new Problem(503,"文件暂时无法移除。");
    },
  };
}
