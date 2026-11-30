export const isPublicPreview = typeof __YIMEN_PUBLIC_PREVIEW__ !== "undefined" && __YIMEN_PUBLIC_PREVIEW__;

export function pageUrl(path) {
  if (!isPublicPreview) return path;
  const url = new URL(path, window.location.origin);
  if (url.pathname !== "/") url.searchParams.set("screen", url.pathname);
  return "/" + url.search + url.hash;
}
