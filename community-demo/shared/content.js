export const reportReasons = {
  privacy: "泄露个人信息",
  harassment: "攻击或骚扰",
  spam: "广告或诈骗",
  policy: "政策信息有误",
  other: "其他违规",
};

export const attachmentLimit = 5 * 1024 * 1024;
export const attachmentTypes = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export function attachmentExtension(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  return Object.hasOwn(attachmentTypes,extension) ? extension : null;
}

export function safeWebUrl(value, httpsOnly = false) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || (httpsOnly && url.protocol !== "https:")) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function postsForResource(posts, resourceId, excludePostId) {
  return posts.filter(post => post.id !== excludePostId &&
    (post.resource === resourceId || post.replies?.some(reply => reply.resource === resourceId)));
}
