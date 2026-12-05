import { activeMember, memberBindings } from "./membership.js";
import { getPost, Problem } from "./storage.js";

// #305 问答回答「有用」。
// 能投的回答：问答帖里仍公开的首层回答（追问和讨论帖回复不参与），帖子本身也仍公开。
// 能投的人：有效试点成员，且不是回答者本人。游客和匿名会话在路由层拦下。
// 资格和写入放在同一个事务里复核，回答在点击期间被撤回或下架时不会写出孤立的票。
const votableAnswer = `SELECT r.id FROM replies r JOIN posts p ON p.id=r.post
  WHERE r.id=? AND r.post=? AND r.parent IS NULL AND r.decision='allow'
    AND p.decision='allow' AND p.type='question'
    AND r.owner IS DISTINCT FROM ? AND ${activeMember}`;

export async function markHelpful(db, actor, postId, replyId, data) {
  if (typeof data.helpful !== "boolean") throw new Problem(400, "请选择是否标记为有用。");
  // #294 之后 getPost 带调用者，私密圈的回答对非成员按不存在处理。
  const post = await getPost(db, postId, actor);
  if (post.type !== "question") throw new Problem(400, "只有问答的回答可以标记有用。");
  const answer = await db.prepare(`SELECT owner FROM replies
    WHERE id=? AND post=? AND parent IS NULL AND decision='allow'`).bind(replyId, post.id).first();
  if (!answer) throw new Problem(404, "回答暂时不可查看。");
  if (answer.owner === actor.id) throw new Problem(403, "不能给自己的回答点「有用」。");
  const keys = [replyId, post.id, actor.id, ...memberBindings(actor)];
  const update = data.helpful
    ? db.prepare(`INSERT INTO answer_helpful(reply,owner,created_at)
        SELECT eligible.id,?,? FROM (${votableAnswer}) eligible
        WHERE 1=1 ON CONFLICT(reply,owner) DO NOTHING`).bind(actor.id, new Date().toISOString(), ...keys)
    : db.prepare(`DELETE FROM answer_helpful WHERE owner=? AND reply IN (${votableAnswer})`).bind(actor.id, ...keys);
  const [check, , total] = await db.batch([
    db.prepare(votableAnswer).bind(...keys),
    update,
    db.prepare("SELECT COUNT(*) AS count FROM answer_helpful WHERE reply=?").bind(replyId),
  ]);
  if (!check.results.length) throw new Problem(409, "回答或加入资格已变化，请刷新后重试。");
  return {helpful: data.helpful, helpfulCount: Number(total.results[0]?.count ?? 0)};
}
