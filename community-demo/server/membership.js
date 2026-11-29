import { Problem, textField } from "./storage.js";

const codeDuration = 10 * 60_000;
const membershipDuration = 30 * 86400_000;
export const verifiedAfter = () => Date.now() - membershipDuration;
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");

async function digest(value) {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(result));
}

export async function identity(request, env) {
  const id = request.headers.get("oai-authenticated-user-id");
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (!id || !email) return null;
  const key = await digest("yimen-campus/" + id);
  const listed = entry => (entry || "").split(",").some(value => value.trim().toLowerCase() === email);
  const role = listed(env.COMMUNITY_MENTORS) ? "mentor" : listed(env.COMMUNITY_DEVELOPERS) ? "dev" : "member";
  return {id:key, name:"同学·" + key.slice(0,8), role, reviewer:listed(env.COMMUNITY_REVIEWERS)};
}

export async function membership(db, owner) {
  return db.prepare("SELECT verified_at AS verifiedAt FROM pilot_members WHERE owner=? AND verified_at>?")
    .bind(owner, verifiedAfter()).first();
}

export function requireReviewer(actor) {
  if (!actor?.reviewer) throw new Problem(403, "仅限审核人员。");
}

export async function requireMember(db, actor) {
  if (!await membership(db, actor.id)) throw new Problem(403, "完成受邀手机号核验后可发言和举报。");
}

export async function issueCode(db, actor, data) {
  requireReviewer(actor);
  const account = textField(data, "account", 64);
  if (!/^[a-f0-9]{64}$/.test(account)) throw new Problem(400, "请填写对方登录后显示的核验编号。");
  if (account === actor.id) throw new Problem(403, "请由另一位审核员核验你的账号。");
  const now = Date.now();
  const code = hex(crypto.getRandomValues(new Uint8Array(8))).toUpperCase();
  const codeHash = await digest(account + ":" + code);
  const issued = await db.prepare(`INSERT INTO pilot_members(owner,verifier,code_hash,code_expires)
    VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
      verifier=excluded.verifier,code_hash=excluded.code_hash,code_expires=excluded.code_expires,
      attempts=0,verified_at=NULL
    WHERE (pilot_members.verified_at IS NULL OR pilot_members.verified_at<=?)
      AND pilot_members.code_expires<=? RETURNING owner`)
    .bind(account,actor.id,codeHash,now + codeDuration,verifiedAfter(),now + codeDuration - 60_000).first();
  if (!issued) throw new Problem(409, "账号已核验，或刚发过核验码，请一分钟后再试。");
  return {code, expiresAt:now + codeDuration};
}

export async function confirmCode(db, actor, data) {
  const code = textField(data, "code", 24).replace(/[ -]/g, "").toUpperCase();
  if (!/^[A-F0-9]{16}$/.test(code)) throw new Problem(400, "请填入收到的 16 位核验码。");
  const codeHash = await digest(actor.id + ":" + code);
  const now = Date.now();
  const updated = await db.prepare(`UPDATE pilot_members SET
    code_hash=CASE WHEN code_hash=? OR attempts>=4 THEN NULL ELSE code_hash END,
    attempts=attempts+1,verified_at=CASE WHEN code_hash=? THEN ? ELSE NULL END
    WHERE owner=? AND code_hash IS NOT NULL AND code_expires>? RETURNING verified_at`)
    .bind(codeHash,codeHash,now,actor.id,now).first();
  if (!updated?.verified_at) throw new Problem(422, "核验码不可用。请核对后重试，或联系审核员。");
  return {verified:true};
}
