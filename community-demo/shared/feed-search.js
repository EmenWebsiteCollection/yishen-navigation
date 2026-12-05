function normalize(text) {
  return text.normalize("NFKC").toLowerCase().replace(/保研|推荐免试/gu,"推免");
}

export function searchKeywords(query) {
  return [...new Set(normalize(query).split(/[\s,、]+/u).filter(Boolean))];
}

export function searchText(fields) {
  return fields.map(value=>normalize(value ?? "").replace(/\s+/gu,"")).join("\n");
}

export function matchFeedPost(post, keywords, {types,profiles,resources,circles}) {
  if (!keywords.length) return {replyId:null};
  const text=searchText([post.title,post.body,post.authorName || profiles[post.author]?.name,
    types[post.type]?.label,circles.get(post.circle),resources.get(post.resource),post.attachment?.name,
    post.policy?.school,post.policy?.department,post.policy?.cohort]);
  const missing=keywords.filter(word=>!text.includes(word));
  if (!missing.length) return {replyId:null};
  const reply=post.replies.find(item=>{
    const content=searchText([item.body,item.authorName || profiles[item.author]?.name,
      resources.get(item.resource),item.attachment?.name]);
    return missing.every(word=>content.includes(word));
  });
  return reply ? {replyId:reply.id} : null;
}
