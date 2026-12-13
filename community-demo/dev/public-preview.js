import { PGlite } from "@electric-sql/pglite";
import baseMigration from "../../supabase/migrations/20261129000100_community_pilot.sql";
import mentorMigration from "../../supabase/migrations/20261130000100_community_pilot_mentor_access.sql";
import lockMigration from "../../supabase/migrations/20261201000100_community_post_locked.sql";
import identityMigration from "../../supabase/migrations/20261203000100_community_identity.sql";
import bioMigration from "../../supabase/migrations/20261203000300_community_profile_bio.sql";
import topicsMigration from "../../supabase/migrations/20261204000100_community_topics.sql";
import activityMigration from "../../supabase/migrations/20261204000300_community_activity_registrations.sql";
import notificationsMigration from "../../supabase/migrations/20261205000200_community_notifications.sql";
import helpfulMigration from "../../supabase/migrations/20261206000500_community_answer_helpful.sql";
import renewalMigration from "../../supabase/migrations/20261206000800_community_membership_renewals.sql";
import featuredMigration from "../../supabase/migrations/20261206000900_community_featured_posts.sql";
import schoolMigration from "../../supabase/migrations/20261206001000_community_school.sql";
import { api } from "../server/api.js";
import { identity } from "../server/membership.js";
import { createPostgresDatabase } from "../server/postgres-db.js";
import { createObjectStore } from "./object-store.mjs";

export const previewAccounts = {
  a: "同学 A · 已受邀",
  b: "同学 B · 待邀请",
  reviewer: "审核员",
  mentor: "宗主",
  dev: "开发组",
  guest: "访客",
};

let account = "a";
let initialized;
const avatarUrls = new Map();
const previewUser = name => name==="guest" ? undefined : {id:"public-preview/"+name,email:name+"@example.test",preview:true};

function previewRequest(path, options) {
  const headers = new Headers(options.headers);
  const request = new Request(new URL(path, location.origin), { ...options, headers });
  if (options.method === "POST") {
    // 这个请求直接交给页内的 API，浏览器的网络层不会填入 Origin。
    const localHeaders = new Headers(request.headers);
    localHeaders.set("Origin", location.origin);
    Object.defineProperty(request, "headers", { value: localHeaders });
  }
  return request;
}

async function start() {
  const engine = await PGlite.create();
  await engine.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit integer);
    CREATE TABLE storage.objects(name text,bucket_id text);
  `);
  await engine.exec(baseMigration);
  await engine.exec(mentorMigration);
  await engine.exec(lockMigration);
  await engine.exec(identityMigration);
  await engine.exec(bioMigration);
  await engine.exec(topicsMigration);
  await engine.exec(activityMigration);
  await engine.exec(notificationsMigration);
  await engine.exec(helpfulMigration);
  await engine.exec(renewalMigration);
  await engine.exec(featuredMigration);
  await engine.exec(schoolMigration);
  // 示例帖子和回复使用独立的浏览器数据库。
  await engine.exec(`
    ALTER TABLE yimen_community.posts ALTER COLUMN owner DROP NOT NULL;
    ALTER TABLE yimen_community.replies ALTER COLUMN owner DROP NOT NULL;
    DELETE FROM yimen_community.circles;
    CREATE TABLE yimen_community.account_numbers (
      uid integer GENERATED ALWAYS AS IDENTITY (MAXVALUE 9999999 NO CYCLE) PRIMARY KEY,
      owner text NOT NULL UNIQUE,
      join_code text NOT NULL UNIQUE
    );
  `);
  const DB = createPostgresDatabase({
    begin: (level, run) => engine.transaction(async transaction => {
      await transaction.exec("SET TRANSACTION " + level);
      return run({
        async unsafe(statement, bindings = []) {
          const { rows, affectedRows } = await transaction.query(statement, bindings);
          return Object.assign(rows, { count: affectedRows });
        },
      });
    }),
  });
  const env = {
    DB, AVATARS: createObjectStore(), ATTACHMENTS: createObjectStore(),
    YIMEN_PREVIEW_ACCOUNTS: "1",
    COMMUNITY_ACCOUNT_NUMBERS_ENABLED: "1",
    COMMUNITY_IDENTITY_GROUPS: "依门内部测试群",
    COMMUNITY_MENTORS: "mentor@example.test",
    COMMUNITY_PREVIEW_MENTOR_ID: "public-preview/mentor",
    COMMUNITY_DEVELOPERS: "dev@example.test",
    COMMUNITY_REVIEWERS: "reviewer@example.test",
  };
  const member = await identity(env,undefined,previewUser("a"));
  // #216 活动报名需要第二个同样手机已验证的账号，静态试玩才能演示他人报名。
  const invited = await identity(env,undefined,previewUser("b"));
  env.COMMUNITY_PREVIEW_PHONE_OWNERS=member.id+","+invited.id;
  await DB.prepare("INSERT INTO pilot_members(owner,verifier,code_expires,verified_at) VALUES(?,?,0,?)")
    .bind(member.id, "example", Date.now()).run();
  return env;
}

async function mapAvatar(item, env, name) {
  const key = item?.avatarUrl;
  if (!key) return;
  if (!avatarUrls.has(key)) {
    const response = await api(previewRequest(key,{}),env,previewUser(name));
    if (!response.ok) return;
    avatarUrls.set(key, URL.createObjectURL(await response.blob()));
  }
  item.avatarUrl = avatarUrls.get(key);
}

export function selectPreviewAccount(name) {
  if (Object.hasOwn(previewAccounts, name)) account = name;
}

export async function fetchPreview(path, options = {}) {
  const name = account;
  if (!initialized) initialized = start().catch(error => { initialized = null; throw error; });
  const env = await initialized;
  const response = await api(previewRequest(path,options),env,previewUser(name));
  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) return response;
  const data = await response.json();
  for (const item of [data.user?.profile, data, ...(data.posts ?? []).flatMap(post => [post, ...post.replies])]) {
    await mapAvatar(item, env, name);
  }
  return Response.json(data, { status: response.status });
}
