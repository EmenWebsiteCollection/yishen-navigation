import test from "node:test";
import assert from "node:assert/strict";
import { handleContent } from "../server/review.js";
import { findOrphanAttachmentKeys } from "../scripts/cleanup-orphan-attachments.mjs";

function createFakeDb({ posts = [], replies = [] } = {}) {
  const state = {
    posts: new Map(posts.map((p) => [p.id, { ...p }])),
    replies: new Map(replies.map((r) => [r.id, { ...r }])),
    events: [],
  };

  function makeStatement(sql) {
    return {
      sql,
      args: [],
      bind(...args) {
        this.args = args;
        return this;
      },
      async first() {
        const table = sql.includes("FROM replies") ? state.replies : state.posts;
        if (sql.includes("SELECT attachment FROM")) {
          const isReply = sql.includes("FROM replies");
          const id = this.args[0];
          const row = table.get(id);
          if (!row) return null;
          if (isReply && row.post !== this.args[1]) return null;
          const owner = isReply ? this.args[2] : this.args[1];
          if (row.owner !== owner) return null;
          if (!["allow", "review", "revise"].includes(row.decision)) return null;
          return { attachment: row.attachment };
        }
        return null;
      },
    };
  }

  return {
    state,
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      const updateStmt = statements[1];
      const sql = updateStmt.sql;
      const isReply = sql.includes("UPDATE replies");
      const table = isReply ? state.replies : state.posts;
      const [decision, reason] = updateStmt.args;
      const clearsAttachment = sql.includes("attachment=NULL");

      let matched = null;
      if (decision === "withdrawn") {
        const id = updateStmt.args[4];
        const row = table.get(id);
        const postId = isReply ? updateStmt.args[5] : null;
        const owner = isReply ? updateStmt.args[6] : updateStmt.args[5];
        if (
          row &&
          (!isReply || row.post === postId) &&
          row.owner === owner &&
          ["allow", "review", "revise"].includes(row.decision)
        ) {
          row.decision = decision;
          row.reason = reason;
          row.reviewed = 1;
          if (clearsAttachment) row.attachment = null;
          matched = { id: row.id };
        }
      } else if (decision === "hidden") {
        const id = updateStmt.args[4];
        const row = table.get(id);
        const postId = isReply ? updateStmt.args[5] : null;
        if (row && (!isReply || row.post === postId) && row.decision === "allow") {
          row.decision = decision;
          row.reason = reason;
          row.reviewed = 1;
          if (clearsAttachment) row.attachment = null;
          matched = { id: row.id };
        }
      }

      if (matched) {
        state.events.push({ target: matched.id, decision, reason });
      }
      return [{ results: [] }, { results: matched ? [matched] : [] }];
    },
  };
}

function createFakeStore(initialKeys = []) {
  const files = new Map(initialKeys.map((k) => [k, new Uint8Array([1, 2, 3])]));
  const deleted = [];
  return {
    files,
    deleted,
    async delete(id) {
      deleted.push(id);
      files.delete(id);
    },
  };
}

test("#227 作者撤回带附件的帖子时清空 attachment 字段并删除私有桶对象", async () => {
  const db = createFakeDb({
    posts: [
      {
        id: "p-101",
        owner: "u-author",
        decision: "allow",
        attachment: JSON.stringify({ name: "notes.pdf", size: 1200 }),
      },
    ],
  });
  const store = createFakeStore(["p-101"]);

  const outcome = await handleContent(
    db,
    { id: "u-author", role: "student" },
    "p-101",
    "withdraw",
    {},
    store
  );

  assert.equal(outcome.decision, "withdrawn");
  assert.equal(db.state.posts.get("p-101").attachment, null);
  assert.deepEqual(store.deleted, ["p-101"]);
  assert.equal(store.files.has("p-101"), false);
});

test("#227 作者撤回带附件的回复时按回复 ID 回收私有桶对象", async () => {
  const db = createFakeDb({
    posts: [{ id: "p-200", owner: "u-other", decision: "allow", attachment: null }],
    replies: [
      {
        id: "r-201",
        post: "p-200",
        owner: "u-replier",
        decision: "review",
        attachment: JSON.stringify({ name: "diagram.png", size: 800 }),
      },
    ],
  });
  const store = createFakeStore(["r-201"]);

  const outcome = await handleContent(
    db,
    { id: "u-replier", role: "student" },
    "p-200",
    "withdraw",
    { replyId: "r-201" },
    store
  );

  assert.equal(outcome.decision, "withdrawn");
  assert.equal(db.state.replies.get("r-201").attachment, null);
  assert.deepEqual(store.deleted, ["r-201"]);
  assert.equal(store.files.has("r-201"), false);
});

test("#227 版务下架(hide)按保留策略保留附件元数据与私有桶对象以便复核", async () => {
  const originalAttachment = JSON.stringify({ name: "evidence.jpg", size: 2048 });
  const db = createFakeDb({
    posts: [
      {
        id: "p-301",
        owner: "u-author",
        decision: "allow",
        attachment: originalAttachment,
      },
    ],
  });
  const store = createFakeStore(["p-301"]);

  const outcome = await handleContent(
    db,
    { id: "u-mod", role: "admin", reviewer: true },
    "p-301",
    "hide",
    { reason: "包含违规内容" },
    store
  );

  assert.equal(outcome.decision, "hidden");
  assert.equal(db.state.posts.get("p-301").attachment, originalAttachment);
  assert.deepEqual(store.deleted, []);
  assert.equal(store.files.has("p-301"), true);
});

test("#227 无附件撤回与非作者撤回不触发误删", async () => {
  const db = createFakeDb({
    posts: [
      { id: "p-401", owner: "u-author", decision: "allow", attachment: null },
      {
        id: "p-402",
        owner: "u-author",
        decision: "allow",
        attachment: JSON.stringify({ name: "keep.pdf", size: 100 }),
      },
    ],
  });
  const store = createFakeStore(["p-402"]);

  await handleContent(db, { id: "u-author" }, "p-401", "withdraw", {}, store);
  assert.deepEqual(store.deleted, []);

  await assert.rejects(
    () => handleContent(db, { id: "u-stranger" }, "p-402", "withdraw", {}, store),
    (err) => err.status === 409
  );
  assert.deepEqual(store.deleted, []);
  assert.equal(store.files.has("p-402"), true);
});

test("#227 findOrphanAttachmentKeys 准确识别私有桶中的孤儿附件对象", () => {
  const storedKeys = [
    "attachments/p-live-1",
    "attachments/r-live-2",
    "attachments/p-withdrawn-old",
    "attachments/r-orphan-3",
    "avatars/u-1", // 其他目录不应误判
    "attachments/", // 目录占位符不应误判
  ];
  const referencedIds = ["p-live-1", "r-live-2"];

  const orphans = findOrphanAttachmentKeys(storedKeys, referencedIds);
  assert.deepEqual(orphans, [
    { key: "attachments/p-withdrawn-old", id: "p-withdrawn-old" },
    { key: "attachments/r-orphan-3", id: "r-orphan-3" },
  ]);
});
