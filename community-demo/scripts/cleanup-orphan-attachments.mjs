#!/usr/bin/env node
// community-demo/scripts/cleanup-orphan-attachments.mjs
// 一次性盘点并清理 yimen-community-private/attachments/ 中无数据库引用的孤儿对象（#227）。
// 默认 dry-run，仅列出孤儿对象；传入 --apply 时才实际删除。
import { pathToFileURL } from "node:url";

const BUCKET = "yimen-community-private";
const DIRECTORY = "attachments";

/**
 * 纯函数：根据存储桶中的对象键列表与数据库仍有效引用的内容 ID 集合，筛出孤儿对象键。
 */
export function findOrphanAttachmentKeys(storageNames, activeIds) {
  const active = activeIds instanceof Set ? activeIds : new Set(activeIds);
  const prefix = `${DIRECTORY}/`;
  return storageNames.flatMap((raw) => {
    if (typeof raw !== "string" || !raw || raw.endsWith("/")) return [];
    // 存储列表接口按目录前缀返回的是裸文件名；也兼容带 attachments/ 前缀的完整键，
    // 其他目录（如 avatars/）的对象不属于附件，直接忽略。
    const name = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
    if (!name || name.includes("/")) return [];
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch {
      decoded = name;
    }
    return !active.has(name) && !active.has(decoded) ? [name] : [];
  });
}

async function listBucketAttachments(supabaseUrl, serviceKey) {
  const names = [];
  const limit = 100;
  let offset = 0;

  while (true) {
    const url = new URL(`/storage/v1/object/list/${BUCKET}`, supabaseUrl);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prefix: DIRECTORY,
        limit,
        offset,
        sortBy: { column: "name", order: "asc" },
      }),
    });
    if (!res.ok) {
      throw new Error(`列举存储对象失败: HTTP ${res.status}`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;
    for (const item of items) {
      if (item?.name) names.push(item.name);
    }
    if (items.length < limit) break;
    offset += limit;
  }

  return names;
}

async function deleteBucketAttachments(supabaseUrl, serviceKey, orphanNames) {
  const batchSize = 50;
  let deleted = 0;
  for (let i = 0; i < orphanNames.length; i += batchSize) {
    const chunk = orphanNames.slice(i, i + batchSize);
    const prefixes = chunk.map((name) => `${DIRECTORY}/${name}`);
    const url = new URL(`/storage/v1/object/${BUCKET}`, supabaseUrl);
    const res = await fetch(url, {
      method: "DELETE",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes }),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`删除孤儿对象失败: HTTP ${res.status}`);
    }
    deleted += chunk.length;
  }
  return deleted;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const includeHidden = process.argv.includes("--include-hidden");
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.COMMUNITY_STORAGE_SERVICE_KEY;

  if (!databaseUrl || !supabaseUrl || !serviceKey) {
    console.error("缺少必要环境变量：DATABASE_URL、SUPABASE_URL、COMMUNITY_STORAGE_SERVICE_KEY");
    process.exit(1);
  }

  const { default: postgres } = await import("postgres");
  const sql = postgres(databaseUrl, { prepare: false });
  try {
    const decisions = includeHidden
      ? ["allow", "review", "revise"]
      : ["allow", "review", "revise", "hidden"];

    const [postRows, replyRows] = await Promise.all([
      sql`SELECT id FROM yimen_community.posts WHERE attachment IS NOT NULL AND decision = ANY(${decisions})`,
      sql`SELECT id FROM yimen_community.replies WHERE attachment IS NOT NULL AND decision = ANY(${decisions})`,
    ]);

    const activeIds = new Set([
      ...postRows.map((row) => row.id),
      ...replyRows.map((row) => row.id),
    ]);
    const storageNames = await listBucketAttachments(supabaseUrl, serviceKey);
    const orphans = findOrphanAttachmentKeys(storageNames, activeIds);

    console.log(`存储桶对象总数: ${storageNames.length}`);
    console.log(`数据库有效引用数: ${activeIds.size}`);
    console.log(`孤儿对象数: ${orphans.length}`);
    for (const name of orphans) {
      console.log(`  - ${DIRECTORY}/${name}`);
    }

    if (!apply) {
      console.log("当前为 dry-run 模式，未执行删除。确认后请加 --apply 运行。");
      return;
    }

    if (orphans.length > 0) {
      const deleted = await deleteBucketAttachments(supabaseUrl, serviceKey, orphans);
      console.log(`已删除 ${deleted} 个孤儿对象。`);
    }
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
