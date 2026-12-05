import { attachmentExtension, attachmentLimit, attachmentTypes } from "../shared/content.js";
import { parseStoredJson, Problem, publicReplies } from "./storage.js";

const signatures = {
  "application/pdf": [0x25,0x50,0x44,0x46,0x2d],
  "image/png": [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],
  "image/jpeg": [0xff,0xd8,0xff],
};

export async function inspectAttachment(file) {
  const name = file.name.normalize("NFC").trim();
  const extension = attachmentExtension(name);
  if (!extension) throw new Problem(415,"请上传 PDF、PNG 或 JPG 文件。");
  if ([...name].length>120 || /[\\/\p{Cc}\p{Cf}]/u.test(name)) {
    throw new Problem(400,"请使用 120 个字以内的普通文件名。");
  }
  if (file.size===0) throw new Problem(400,"附件是空文件，请重新选择。");
  if (file.size>attachmentLimit) throw new Problem(413,"附件最多 5 MB。");
  const type = attachmentTypes[extension];
  const signature = signatures[type];
  const header = new Uint8Array(await file.slice(0,signature.length).arrayBuffer());
  if (!signature.every((byte,index)=>header[index]===byte)) {
    throw new Problem(415,"文件内容与扩展名不匹配，请重新选择。");
  }
  return {name,size:file.size};
}

export async function discardAttachment(store,id) {
  try { await store.delete(id); } catch { console.warn("Unable to discard an unused attachment."); }
}

export async function downloadAttachment(db,store,postId,replyId,{signal} = {}) {
  const lookup = replyId
    ? db.prepare(`${publicReplies} SELECT r.attachment FROM replies r JOIN public_replies v ON v.id=r.id
        WHERE r.post=? AND r.id=?`).bind(postId,replyId)
    : db.prepare("SELECT attachment FROM posts WHERE id=? AND decision='allow'").bind(postId);
  const row = await lookup.first();
  const attachment = parseStoredJson(row?.attachment);
  const key = replyId ?? postId;
  const file = attachment && (signal ? await store?.get(key,{signal}) : await store?.get(key));
  if (!file) throw new Problem(404,"附件暂时不可下载。");
  const filename = encodeURIComponent(attachment.name).replace(/['()*]/g,char =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase());
  const extension = attachmentExtension(attachment.name);
  return new Response(file.body,{headers:{
    "Content-Type":"application/octet-stream",
    "Content-Disposition":`attachment; filename="material.${extension}"; filename*=UTF-8''${filename}`,
    "Cache-Control":"private, no-store",
    "Cross-Origin-Resource-Policy":"same-origin",
    "X-Content-Type-Options":"nosniff",
  }});
}
