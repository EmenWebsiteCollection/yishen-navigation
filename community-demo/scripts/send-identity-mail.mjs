import postgres from "postgres";
import { createPostgresDatabase } from "../server/postgres-db.js";
import { identityMailEnabled, runIdentityMail } from "../server/identity-mail-queue.js";
import { identityMailSender } from "../server/identity-mail-delivery.mjs";

const env=process.env;
if (!identityMailEnabled(env)) {
  console.log("站内通知邮件未启用。");
} else {
  let sql;
  try {
    if (!env.COMMUNITY_DATABASE_URL) throw new Error("缺少社区数据库连接。");
    const send=identityMailSender(env);
    sql=postgres(env.COMMUNITY_DATABASE_URL,{max:1,prepare:false,ssl:"verify-full",connect_timeout:8});
    const {processed}=await runIdentityMail(createPostgresDatabase(sql),env,send);
    console.log("本次处理邮件任务 "+processed+" 条。");
  } catch {
    console.error("社区邮件批次未完成，请检查配置、迁移与邮件状态。");
    process.exitCode=1;
  } finally {
    await sql?.end({timeout:2});
  }
}
