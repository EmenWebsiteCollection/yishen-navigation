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
    const {processed,failed,unknown}=await runIdentityMail(createPostgresDatabase(sql),env,send);
    console.log("本次处理邮件任务 "+processed+" 条，发信服务拒绝 "+failed+" 条，结果不明 "+unknown+" 条。");
    // 批内有 failed（发信服务明确拒绝）或 unknown（发送结果不明）时返回非零退出码，定时任务据此告警。
    if (failed+unknown>0) {
      console.error("本次批次有 "+(failed+unknown)+" 条邮件未确认送达，请到审核台「事务邮件」核对后重试或重排。");
      process.exitCode=1;
    }
  } catch {
    console.error("社区邮件批次未完成，请检查配置、迁移与邮件状态。");
    process.exitCode=1;
  } finally {
    await sql?.end({timeout:2});
  }
}
