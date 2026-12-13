import { activeMember, memberBindings, requireMember } from "./membership.js";
import { moderate } from "./moderate.js";
import { ownProfile, Problem, profileColumns, profileView, textField } from "./storage.js";
import { validateNickname } from "../../shared/nickname.js";

export const avatarLimit = 192 * 1024;

export async function readProfile(db,id) {
  const profile = await db.prepare(`SELECT ${profileColumns} FROM community_profiles WHERE public_id=?`).bind(id).first();
  if (!profile) throw new Problem(404,"暂时无法查看这个主页。");
  return profileView(profile);
}

export async function editProfile(db,actor,data) {
  // 昵称规则与导航站共用 shared/nickname.js（#191），不要在这里另写一份
  const checked = validateNickname(data.name);
  if (!checked.ok) throw new Problem(400,checked.error + "。");
  const name = checked.value;
  const handle = textField(data,"handle",24).normalize("NFKC").toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{2,23}$/.test(handle)) {
    throw new Problem(400,"社区 ID 请用 3 到 24 个字母、数字、下划线或短横线，以字母或数字开头。");
  }
  const current = await ownProfile(db,actor);
  if (/^u_[a-f0-9]{20}$/.test(handle) && handle !== current.handle) {
    throw new Problem(400,"请选择其他社区 ID。");
  }
  let bio = current.bio ?? "";
  if (data.bio !== undefined) {
    if (typeof data.bio !== "string") throw new Problem(400,"请检查个人简介格式。");
    const normalizedBio = data.bio.normalize("NFC").replace(/\r\n?/g,"\n").trim();
    if ([...normalizedBio].length > 300 || /[\p{Cc}\p{Cf}]/u.test(normalizedBio.replace(/\n/g, ""))) {
      throw new Problem(400,"个人简介请控制在 300 个字以内，且不要包含特殊控制字符。");
    }
    bio = normalizedBio;
  }
  const verdict = moderate(name,handle,bio);
  if (verdict.decision !== "allow") throw new Problem(422,verdict.reason);
  // #195 学校必填、院系选填：界面强制必填；服务端只校验格式，空值按未填写处理，避免历史资料无法保存。
  const text60 = (value, label) => {
    if (typeof value !== "string") throw new Problem(400,label + "格式有误。");
    const normalized = value.normalize("NFC").trim();
    if ([...normalized].length > 60 || /[\p{Cc}\p{Cf}]/u.test(normalized)) {
      throw new Problem(400,label + "请控制在 60 个字以内，且不要包含特殊控制字符。");
    }
    return normalized || null;
  };
  const school = data.school === undefined ? (current.school ?? null) : text60(data.school,"学校");
  const department = data.department === undefined ? (current.department ?? null) : text60(data.department,"院系");
  const saved = await db.prepare(`UPDATE community_profiles SET display_name=?,handle=?,bio=?,school=?,department=?
    WHERE owner=? AND ${activeMember}
      AND NOT EXISTS (SELECT 1 FROM community_profiles WHERE handle=? AND owner<>?)
    RETURNING ${profileColumns}`)
    .bind(name,handle,bio,school,department,actor.id,...memberBindings(actor),handle,actor.id).first();
  if (!saved) {
    await requireMember(db,actor);
    throw new Problem(409,"这个社区 ID 已被使用，请换一个。");
  }
  return profileView(saved);
}

function validAvatar(bytes) {
  if (bytes.length < 45) return false;
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const width = data.getUint32(16), height = data.getUint32(20);
  if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452 ||
      width < 1 || width > 192 || height < 1 || height > 192) return false;

  let hasImage = false;
  for (let offset=33; offset+12 <= bytes.length;) {
    const length = data.getUint32(offset), tag = data.getUint32(offset+4);
    const end = offset + 12 + length;
    if (end > bytes.length || tag === 0x6163544c) return false; // acTL, animated PNG
    if (tag === 0x49444154 && length) hasImage = true; // IDAT
    if (tag === 0x49454e44) { // IEND
      return hasImage && length === 0 && end === bytes.length && data.getUint32(end-4) === 0xae426082;
    }
    offset = end;
  }
  return false;
}

async function discardAvatar(store,key) {
  if (!key) return;
  try { await store.delete(key); } catch { console.warn("Unable to remove an unused community avatar."); }
}

export async function saveAvatar(db,store,actor,bytes,{signal} = {}) {
  if (!store) throw new Problem(503,"头像存储暂未连接。");
  if (!validAvatar(bytes)) throw new Problem(422,"头像无法读取，请重新选择图片。");
  const current = await ownProfile(db,actor);
  const key = crypto.randomUUID();
  await (signal ? store.put(key,bytes,{signal}) : store.put(key,bytes));

  let saved;
  try {
    saved = await db.prepare(`UPDATE community_profiles SET avatar_key=?
      WHERE owner=? AND avatar_key IS NOT DISTINCT FROM ? AND ${activeMember} RETURNING ${profileColumns}`)
      .bind(key,actor.id,current.avatarKey,...memberBindings(actor)).first();
  } catch (error) {
    const active = await ownProfile(db,actor).catch(() => null);
    if (active?.avatarKey === key) saved = active;
    else {
      if (active) await discardAvatar(store,key);
      throw error;
    }
  }
  if (!saved) {
    await discardAvatar(store,key);
    await requireMember(db,actor);
    throw new Problem(409,"头像已在另一处更新，请重试。");
  }
  await discardAvatar(store,current.avatarKey);
  return profileView(saved);
}

export async function readAvatar(db,store,key,{signal} = {}) {
  const reference = await db.prepare("SELECT 1 FROM community_profiles WHERE avatar_key=?").bind(key).first();
  const image = reference && (signal ? await store?.get(key,{signal}) : await store?.get(key));
  if (!image) throw new Problem(404,"头像暂时不可查看。");
  return new Response(image.body,{headers:{
    "Content-Type":"image/png",
    "Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin",
    "X-Content-Type-Options":"nosniff",
  }});
}
