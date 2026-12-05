export const navigationSite = "https://yishennav.raicco.cn/";
export const navigationAccountSettings = new URL("profile?tab=settings", navigationSite).href;
export const navigationPasswordRecovery = new URL("forgot-password", navigationSite).href;

export function communityPage(pathname) {
  const path = pathname.replace(/\/$/, "") || "/";
  const thread = /^\/forum\/([\w-]+)$/.exec(path);
  if (thread) return { screen: "thread", postId: thread[1] };
  const profile = /^\/u\/([a-f0-9-]{36})$/.exec(path);
  if (profile) return { screen: "member", profileId: profile[1] };

  switch (path) {
    case "/":
    case "/forum": return { screen: "home" };
    case "/join": return { screen: "join" };
    case "/activities": return { screen: "activities" };
    case "/profile": return { screen: "profile", ownProfile: true };
    case "/profile/security": return { screen: "security", ownProfile: true };
    case "/review": return { screen: "review" };
    default: return { screen: "missing" };
  }
}

export function communityJoinReturn(value, origin, preview = false) {
  if (!value?.startsWith("/") || value.length > 2048) return "";
  try {
    const url = new URL(value,origin);
    if (url.origin !== origin) return "";
    const route = communityPage(preview ? url.searchParams.get("screen") || url.pathname : url.pathname);
    if (["missing","join"].includes(route.screen)) return "";
    if (/^#invite=/i.test(url.hash)) url.hash = "";
    return url.pathname + url.search + url.hash;
  } catch {return "";}
}
