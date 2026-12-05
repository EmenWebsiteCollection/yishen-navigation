// src/services/profile-bridge.js
// 个人主页与依门论坛预对接逻辑（#270）：
// - 明确导航与论坛之间可共享的公开字段范围（仅昵称、头像、公开简介），严格排除 UID、入群码、认证图片、审核结果与联系方式。
// - 根据论坛开放配置、目标主页存在性与访问权限计算「论坛主页」入口行为。

export const SHARED_FORUM_PROFILE_FIELDS = Object.freeze(['username', 'avatar_url', 'bio']);
const EXCLUDED_SENSITIVE_FIELDS = Object.freeze([
  'uid',
  'join_code',
  'joinCode',
  'evidence',
  'review_status',
  'email',
  'phone',
  'is_admin',
]);

/**
 * 清洗可同步到论坛/公开主页的资料字段，确保敏感字段永不进入公开输出。
 */
export function pickSharedForumProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    return { username: '', avatar_url: null, bio: '' };
  }
  const safe = {
    username: typeof profile.username === 'string' ? profile.username.trim() : '',
    avatar_url: typeof profile.avatar_url === 'string' && /^https?:\/\//.test(profile.avatar_url)
      ? profile.avatar_url
      : null,
    bio: typeof profile.bio === 'string' ? profile.bio.trim() : '',
  };
  for (const forbidden of EXCLUDED_SENSITIVE_FIELDS) {
    if (forbidden in safe) delete safe[forbidden];
  }
  return safe;
}

/**
 * 计算论坛预对接入口的状态与跳转行为。
 * @param {{ forumBaseUrl?: string, forumProfileId?: string | null, isSelf?: boolean, canViewForum?: boolean }} opts
 */
export function resolveForumBridgeState({
  forumBaseUrl = '',
  forumProfileId = null,
  isSelf = false,
  canViewForum = false,
} = {}) {
  const rawBase = typeof forumBaseUrl === 'string' ? forumBaseUrl.trim() : '';
  let validBase = '';
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        validBase = parsed.href.replace(/\/+$/, '');
      }
    } catch {
      validBase = '';
    }
  }

  if (!validBase) {
    return {
      status: 'coming_soon',
      visible: true,
      href: '/forum',
      external: false,
      label: '了解论坛开放进度',
      description: isSelf
        ? '依门论坛正在内测中。开放后将自动关联当前账号的昵称、头像与公开简介（不会公开 UID、认证截图或联系方式）。'
        : '依门论坛正在内测中，开放后可在此查看该作者的论坛主页与公开讨论动态。',
    };
  }

  if (!canViewForum) {
    return {
      status: 'restricted',
      visible: true,
      href: validBase,
      external: true,
      label: '前往依门论坛',
      description: isSelf
        ? '需先通过依门成员核验并加入论坛后，才能同步展示个人论坛主页与动态。'
        : '论坛内容仅对已入会成员开放，登录后可前往论坛查看成员主页。',
    };
  }

  if (!forumProfileId) {
    return {
      status: 'pending_profile',
      visible: isSelf,
      href: isSelf ? `${validBase}/profile` : validBase,
      external: true,
      label: isSelf ? '激活论坛主页' : '前往论坛',
      description: isSelf
        ? '你的导航账号已可关联论坛，前往论坛即可生成个人成员主页并同步公开简介。'
        : '该作者暂未公开论坛成员主页。',
    };
  }

  return {
    status: 'ready',
    visible: true,
    href: `${validBase}/u/${encodeURIComponent(forumProfileId)}`,
    external: true,
    label: '查看论坛主页 ↗',
    description: '已关联依门论坛账号，支持在作品、公开主页与论坛讨论之间互通。',
  };
}

/**
 * 构建站内相对路由（配合 React Router basename 自动保留 GitHub Pages 子路径）。
 */
export function buildCreatorSubpath(userId, subpath = '') {
  const safeId = encodeURIComponent(String(userId || '').trim());
  if (!safeId) return '/';
  if (!subpath) return `/user/${safeId}`;
  const normalized = String(subpath).replace(/^\/+/, '');
  return `/user/${safeId}/${normalized}`;
}
