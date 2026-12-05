import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import assert from "node:assert/strict";
import { test } from "node:test";
import { handleContent } from "../server/review.js";
import { findOrphanAttachmentKeys } from "../scripts/cleanup-orphan-attachments.mjs";

function createMockDb({ updated = true } = {}) {
  const executed = [];
  const db = {
    executed,
    prepare(sql) {
      return {
        bind(...params) {
          // 撤回前会先读一次附件元数据，这里模拟内容带有附件。
          return { sql, params, first: async () => ({ attachment: JSON.stringify({ name: "a.pdf", size: 1 }) }) };
        },
      };
    },
    async batch(statements) {
      executed.push(...statements);
      return [
        { results: [] },
        { results: updated ? [{ id: "p-1" }] : [] },
      ];
    },
  };
  return db;
}

test("作者撤回帖子时清空 posts.attachment 并删除私有桶对象", async () => {
  const db = createMockDb({ updated: true });
  const deleted = [];
  const store = {
    async delete(id) {
      deleted.push(id);
    },
  };

  const res = await handleContent(db, { id: "u-author" }, "p-101", "withdraw", {}, store);
  assert.deepEqual(res, { decision: "withdrawn" });
  const updateSql = db.executed[1].sql;
  assert.match(updateSql, /UPDATE posts SET decision=\?,reason=\?,reviewed=1,attachment=NULL/);
  assert.deepEqual(deleted, ["p-101"]);
});

test("作者撤回回复时清空 replies.attachment 并删除对应回复附件对象", async () => {
  const db = createMockDb({ updated: true });
  const deleted = [];
  const store = {
    async delete(id) {
      deleted.push(id);
    },
  };

  const res = await handleContent(db, { id: "u-author" }, "p-101", "withdraw", { replyId: "r-202" }, store);
  assert.deepEqual(res, { decision: "withdrawn" });
  const updateSql = db.executed[1].sql;
  assert.match(updateSql, /UPDATE replies SET decision=\?,reason=\?,reviewed=1,attachment=NULL/);
  assert.deepEqual(deleted, ["r-202"]);
});

test("审核员下架帖子时保留 attachment 与私有桶对象，为后续恢复留余地", async () => {
  const db = createMockDb({ updated: true });
  const deleted = [];
  const store = {
    async delete(id) {
      deleted.push(id);
    },
  };

  const res = await handleContent(
    db,
    { id: "u-reviewer", reviewer: true },
    "p-101",
    "hide",
    { reason: "包含违规内容" },
    store
  );
  assert.deepEqual(res, { decision: "hidden" });
  const updateSql = db.executed[1].sql;
  assert.equal(updateSql.includes("attachment=NULL"), false);
  assert.deepEqual(deleted, []);
});

test("孤儿清理筛查函数准确识别未被引用的存储对象", () => {
  const orphans = findOrphanAttachmentKeys(
    ["p-active", "p-withdrawn", "r-orphan", "p-hidden"],
    new Set(["p-active", "p-hidden"])
  );
  assert.deepEqual(orphans, ["p-withdrawn", "r-orphan"]);
});
