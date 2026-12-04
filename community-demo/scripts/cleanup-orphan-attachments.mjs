#!/usr/bin/env node
// community-demo/scripts/cleanup-orphan-attachments.mjs
// Issue #227：巡检并清理社区私有桶（yimen-community-private/attachments/）中无数据库引用的孤儿附件对象。
// 默认仅输出清理清单（--dry-run），需显式传入 --apply 才会调用对象存储删除接口。

import { readFile } from "node:fs/promises";
import { createSupabaseObjectStore } from "../server/supabase-store.js";
import { upstreamFetch, UPSTREAM_DEADLINES_MS } from "../server/upstream.js";

const DEFAULT_PREFIX = "attachments/";
const DEFAULT_BUCKET = "yimen-community-private";

/**
 * 纯函数：根据私有桶对象键列表与数据库有效引用 ID 集合，计算孤儿对象键与对应附件 ID。
 * - storedKeys: 对象键数组（可带或不带 `attachments/` 前缀）
 * - referencedIds: 数据库中仍存在且 attachment IS NOT NULL 且 decision <> 'withdrawn' 的帖子/回复 ID 集合
 */
export function findOrphanAttachmentKeys(storedKeys, referencedIds, prefix = DEFAULT_PREFIX) {
  const validSet = referencedIds instanceof Set ? referencedIds : new Set(referencedIds || []);
  const orphans = [];

  for (const rawKey of storedKeys || []) {
    if (typeof rawKey !== "string" || !rawKey.trim()) continue;
    const normalized = rawKey.trim();
    if (prefix && !normalized.startsWith(prefix)) continue;

    const encodedId = prefix ? normalized.slice(prefix.length) : normalized;
    if (!encodedId || encodedId.endsWith("/")) continue;

    let id = encodedId;
    try {
      id = decodeURIComponent(encodedId);
    } catch {
      id = encodedId;
    }

    if (!validSet.has(id)) {
      orphans.push({ key: normalized, id });
    }
  }

  return orphans;
}

async function listSupabaseAttachmentKeys(env, { bucket = DEFAULT_BUCKET, prefix = "attachments" } = {}) {
  const url = new URL(`/storage/v1/object/list/${bucket}`, env.SUPABASE_URL);
  const key = env.COMMUNITY_STORAGE_SERVICE_KEY;
  if (url.protocol !== "https:" || !key) {
    throw new Error("缺少 SUPABASE_URL（HTTPS）或 COMMUNITY_STORAGE_SERVICE_KEY。");
  }

  const keys = [];
  let offset = 0;
  const limit = 100;

  for (;;) {
    const { response, data } = await upstreamFetch(
      url,
      {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prefix, limit, offset, sortBy: { column: "name", order: "asc" } }),
      },
      {
        timeoutMs: UPSTREAM_DEADLINES_MS.storageRead,
        readMode: "json",
        timeoutMessage: "列举附件存储对象超时。",
        unavailableMessage: "无法列举附件存储对象。",
      }
    );

    if (!response.ok || !Array.isArray(data)) {
      throw new Error(`列举附件存储失败：HTTP ${response.status}`);
    }

    for (const item of data) {
      if (item?.name) keys.push(`${prefix}/${item.name}`);
    }

    if (data.length < limit) break;
    offset += limit;
  }

  return keys;
}

function parseCliArgs(argv) {
  const args = { apply: false, manifest: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--apply") args.apply = true;
    else if (token === "--dry-run") args.apply = false;
    else if (token === "--manifest" && argv[i + 1]) {
      args.manifest = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  let storedKeys = [];
  let referencedIds = [];

  if (args.manifest) {
    const raw = await readFile(args.manifest, "utf8");
    const parsed = JSON.parse(raw);
    referencedIds = Array.isArray(parsed.referencedIds) ? parsed.referencedIds : [];
    storedKeys = Array.isArray(parsed.storedKeys)
      ? parsed.storedKeys
      : await listSupabaseAttachmentKeys(process.env);
  } else {
    console.error(
      "用法: node community-demo/scripts/cleanup-orphan-attachments.mjs --manifest <清单.json> [--dry-run|--apply]\n" +
      "清单 JSON 格式: {\"referencedIds\": [\"p-...\", \"r-...\"], \"storedKeys\": [\"attachments/p-...\"]（可选，省略则从 Supabase 私有桶在线列举）}"
    );
    process.exitCode = 2;
    return;
  }

  const orphans = findOrphanAttachmentKeys(storedKeys, referencedIds);
  console.log(
    JSON.stringify(
      {
        mode: args.apply ? "apply" : "dry-run",
        totalStored: storedKeys.length,
        totalReferenced: referencedIds.length,
        orphanCount: orphans.length,
        orphans: orphans.map((item) => item.key),
      },
      null,
      2
    )
  );

  if (!args.apply || orphans.length === 0) return;

  const store = createSupabaseObjectStore(process.env, "attachments");
  let deleted = 0;
  let failed = 0;

  for (const item of orphans) {
    try {
      await store.delete(item.id);
      deleted += 1;
    } catch (error) {
      failed += 1;
      console.error(`清理失败 ${item.key}: ${error?.message || error}`);
    }
  }

  console.log(`清理完成：成功 ${deleted} 个，失败 ${failed} 个。`);
  if (failed > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;
if (isMain) {
  runCli().catch((error) => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
