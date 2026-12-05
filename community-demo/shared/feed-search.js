// 全角半角（NFKC）、英文大小写与「保研/推荐免试 → 推免」同义词只在这里归一化。
// 服务端 feed 查询（server/feed.js）、列表筛选和发问提示（ui/）都从这里取，不要再复制一份。
export function normalizeFeedText(text) {
  return String(text ?? "").normalize("NFKC").toLowerCase().replace(/保研|推荐免试/gu,"推免");
}

// 去掉空白与标点后比较，用于「标题/正文是否包含关键词」这类不看格式的判断。
export function compactFeedText(text) {
  return normalizeFeedText(text).replace(/[^\p{L}\p{N}]/gu,"");
}

export function searchKeywords(query) {
  return [...new Set(normalizeFeedText(query).split(/[\s,、]+/u).filter(Boolean))];
}

export function searchText(fields) {
  return fields.map(value=>normalizeFeedText(value).replace(/\s+/gu,"")).join("\n");
}

export function matchFeedPost(post, keywords, {types,profiles,resources,circles}) {
  if (!keywords.length) return {replyId:null};
  const text=searchText([post.title,post.body,post.authorName || profiles[post.author]?.name,
    types[post.type]?.label,circles.get(post.circle),resources.get(post.resource),post.attachment?.name,
    post.policy?.school,post.policy?.department,post.policy?.cohort]);
  const missing=keywords.filter(word=>!text.includes(word));
  if (!missing.length) return {replyId:null};
  const reply=(post.replies ?? []).find(item=>{
    const content=searchText([item.body,item.authorName || profiles[item.author]?.name,
      resources.get(item.resource),item.attachment?.name]);
    return missing.every(word=>content.includes(word));
  });
  return reply ? {replyId:reply.id} : null;
}
