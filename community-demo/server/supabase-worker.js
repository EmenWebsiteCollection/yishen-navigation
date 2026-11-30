import postgres from "postgres";
import { createPostgresDatabase } from "./postgres-db.js";
import { createSupabaseObjectStore } from "./supabase-store.js";
import worker from "./worker.js";

export default {
  async fetch(request,env,context) {
    if (!new URL(request.url).pathname.startsWith("/api/")) return worker.fetch(request,env);
    if (!env.COMMUNITY_DATABASE_URL || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.COMMUNITY_STORAGE_SERVICE_KEY) {
      return Response.json({error:"社区的依门账号、数据库或文件存储尚未配置。"},
        {status:503,headers:{"Cache-Control":"private, no-store"}});
    }
    const sql = postgres(env.COMMUNITY_DATABASE_URL,{
      max:1, prepare:false, ssl:"verify-full", connect_timeout:8,
    });
    const community = {
      ...env,
      COMMUNITY_AUTH:"supabase",
      DB:createPostgresDatabase(sql),
      AVATARS:createSupabaseObjectStore(env,"avatars"),
      ATTACHMENTS:createSupabaseObjectStore(env,"attachments"),
    };
    try { return await worker.fetch(request,community); }
    finally { context.waitUntil(sql.end({timeout:2})); }
  },
};
