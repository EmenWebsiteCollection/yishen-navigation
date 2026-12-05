import test from "node:test";
import assert from "node:assert/strict";
import { handleContent } from "../server/review.js";

test("#237-15 版务下架帖子或回复时在事务内同步关闭对应未处理举报", async () => {
  const executedBatches = [];
  const reports = [
    { id: "rep-1", post: "p-10", reply: "", closed: 0 },
    { id: "rep-2", post: "p-10", reply: "r-11", closed: 0 },
    { id: "rep-3", post: "p-99", reply: "", closed: 0 },
  ];

  const db = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
      };
    },
    async batch(statements) {
      executedBatches.push(statements);
      // 同一事务内：[2] 为被关闭的举报逐条写入 report_hidden 流水，[3] 按流水关闭举报。
      const eventStmt = statements[2];
      const closeStmt = statements[3];
      if (eventStmt && /report_hidden/.test(eventStmt.sql) && closeStmt && /UPDATE reports SET closed=1/.test(closeStmt.sql)) {
        const scoped = /hidden_threads/.test(eventStmt.sql);
        const [postId, replyFilter] = scoped ? eventStmt.args : [closeStmt.args[0], ""];
        for (const r of reports) {
          if (r.closed === 0 && r.post === postId && (replyFilter === "" || r.reply === replyFilter)) {
            r.closed = 1;
          }
        }
      }
      return [{ results: [] }, { results: [{ id: "p-10" }] }, { results: [] }, { results: [] }];
    },
  };

  // 下架整帖：关闭该帖及其回复的未处理举报，不影响其他帖子
  const postOutcome = await handleContent(
    db,
    { id: "u-mod", role: "admin", reviewer: true },
    "p-10",
    "hide",
    { reason: "包含违规外链" }
  );
  assert.equal(postOutcome.decision, "hidden");
  // 流水、处置、举报流水、关闭举报，以及 #303 给内容作者的通知。
  assert.equal(executedBatches[0].length, 5);
  assert.match(executedBatches[0][4].sql, /INSERT INTO notifications/);
  assert.equal(reports[0].closed, 1);
  assert.equal(reports[1].closed, 1);
  assert.equal(reports[2].closed, 0);

  // 下架单条回复：仅关闭该回复对应的举报
  reports[0].closed = 0;
  reports[1].closed = 0;
  const replyOutcome = await handleContent(
    db,
    { id: "u-mod", role: "admin", reviewer: true },
    "p-10",
    "hide",
    { replyId: "r-11", reason: "人身攻击" }
  );
  assert.equal(replyOutcome.decision, "hidden");
  assert.equal(reports[0].closed, 0);
  assert.equal(reports[1].closed, 1);
});
