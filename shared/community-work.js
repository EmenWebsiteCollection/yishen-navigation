const workId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function communityWorkId(value) {
  return typeof value === "string" && workId.test(value) ? value.toLowerCase() : "";
}

export function workResourceId(id) {
  const key = communityWorkId(id);
  return key ? "work:"+key : "";
}

export function workIdFromResource(resource) {
  return typeof resource === "string" && resource.startsWith("work:") ? communityWorkId(resource.slice(5)) : "";
}

export function communityWorkLink(origin,work) {
  const id = communityWorkId(work?.id);
  if (!id || work.visibility !== "public" || !origin) return "";
  try {
    const target = new URL(origin);
    if (target.protocol !== "https:" || target.username || target.password) return "";
    target.search = new URLSearchParams({work:id});
    target.hash = "";
    return target.href;
  } catch {return "";}
}
