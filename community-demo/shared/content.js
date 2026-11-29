export const reportReasons = {
  privacy: "泄露个人信息",
  harassment: "攻击或骚扰",
  spam: "广告或诈骗",
  policy: "政策信息有误",
  other: "其他违规",
};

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
