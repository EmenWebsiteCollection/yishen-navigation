import { formatJoinCode, formatUid, invitationTarget, joinCodeAlphabet, joinCodeLength, uidLimit } from "../../shared/account-numbers.js";
import { Problem, textField } from "./storage.js";

export const accountNumbersEnabled = env => env.COMMUNITY_ACCOUNT_NUMBERS_ENABLED === "1";
const fields = 'uid,join_code AS "joinCode"';

async function previewNumbers(db, owner) {
  const lookup = db.prepare(`SELECT ${fields} FROM account_numbers WHERE owner=?`).bind(owner);
  for (let attempt = 0; attempt < 8; attempt++) {
    const existing = await lookup.first();
    if (existing) return existing;
    const code = Array.from(crypto.getRandomValues(new Uint8Array(joinCodeLength)), value => joinCodeAlphabet[value % 32]).join("");
    const inserted = await db.prepare(`INSERT INTO account_numbers(owner,join_code) VALUES(?,?)
      ON CONFLICT DO NOTHING RETURNING ${fields}`).bind(owner,code).first();
    if (inserted) return inserted;
  }
  return null;
}

export async function ownAccountNumbers(db, env, actor, navigationUser) {
  const record = env.COMMUNITY_AUTH === "supabase"
    ? await db.prepare("SELECT * FROM yimen_account.ensure_account_numbers(CAST(? AS uuid))").bind(navigationUser.id).first()
    : await previewNumbers(db,actor.id);
  if (!record || Number(record.uid)>uidLimit) throw new Problem(503,"加入代码暂时无法获取。");
  return {uid:formatUid(record.uid),joinCode:formatJoinCode(record.joinCode)};
}

export async function resolveInvitationAccount(db, env, data) {
  const enabled = accountNumbersEnabled(env);
  const target = invitationTarget(textField(data,"account",enabled ? 80 : 64));
  if (target?.owner) return target.owner;
  if (!enabled) throw new Problem(400,"请填写对方登录后显示的加入编号。");
  if (!target) throw new Problem(400,"请输入 7 位 UID、加入代码或旧版加入编号。");
  const account = env.COMMUNITY_AUTH === "supabase"
    ? await db.prepare("SELECT owner FROM yimen_account.find_community_account(CAST(? AS integer),CAST(? AS text))")
      .bind(target.uid ?? null,target.joinCode ?? null).first()
    : await (target.uid
      ? db.prepare("SELECT owner FROM account_numbers WHERE uid=?").bind(target.uid)
      : db.prepare("SELECT owner FROM account_numbers WHERE join_code=?").bind(target.joinCode)).first();
  if (!account) throw new Problem(404,"未找到对应账号，请核对 UID 或加入代码。");
  return account.owner;
}
