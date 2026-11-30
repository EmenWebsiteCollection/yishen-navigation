// src/services/display-name.js
// Issue #191：导航站统一的展示名读取（纯逻辑，可单测）
//
// 说明：登录凭据是 Supabase Auth 邮箱（用户名@nav.local），与 profiles.username 无关。
// profiles.username 是站内各处署名（作品、评论、想法、创作者主页）实际读取的字段，
// 因此直接把它作为「展示昵称」，修改它不影响登录，也不影响按账号 ID 关联的作品和评论。
// 昵称校验规则见 shared/nickname.js（与社区共用）。

/**
 * 统一的展示名读取：优先昵称，历史账号缺少昵称时回退到登录用户名
 * @param {{ username?: string } | null | undefined} profile - profiles 行
 * @param {{ email?: string } | null | undefined} user - Supabase Auth 用户
 * @returns {string}
 */
export const getDisplayName = (profile, user) => {
  const nickname = typeof profile?.username === 'string' ? profile.username.trim() : '';
  if (nickname) return nickname;
  const email = user?.email || '';
  if (email.endsWith('@nav.local')) return email.slice(0,-10) || '用户';
  return user?.id ? '创作者·' + user.id.slice(0,8) : '用户';
};
