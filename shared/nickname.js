// shared/nickname.js
// 依门昵称规则：导航站（src/）和社区（community-demo/）共用这一份，不要在别处复制。
// 规则沿用社区试点 D9 的昵称校验（#191，见 #198 名称模型讨论）：
//   1. 去掉首尾空白，做 Unicode NFC 编码统一，再去一次首尾空白
//   2. 不能为空
//   3. 最多 30 个字（按字符计数：一个汉字或一个 emoji 都算 1 个）
//   4. 不能含 Unicode 控制字符（Cc）和格式字符（Cf），例如零宽字符、文字方向控制符
// 纯函数、无依赖，浏览器和 Node 都能直接引用。
// 数据库触发器 supabase/migrations/20261130000200_profile_nickname_check.sql 是同一规则的兜底，改这里时一起改。

export const NICKNAME_MAX_LENGTH = 30;

const INVISIBLE = /[\p{Cc}\p{Cf}]/u;

/**
 * 校验并规范化昵称
 * @param {unknown} raw - 用户输入
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function validateNickname(raw) {
  const value = typeof raw === "string" ? raw.trim().normalize("NFC").trim() : "";
  if (!value) return { ok: false, error: "昵称不能为空" };
  if ([...value].length > NICKNAME_MAX_LENGTH) {
    return { ok: false, error: `昵称最多 ${NICKNAME_MAX_LENGTH} 个字` };
  }
  if (INVISIBLE.test(value)) return { ok: false, error: "昵称不能包含不可见字符" };
  return { ok: true, value };
}
