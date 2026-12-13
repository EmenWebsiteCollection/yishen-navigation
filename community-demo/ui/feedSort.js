export function replyCount(post) {
  const replies = post.replies || [];
  return post.type === "question" ? replies.filter(reply => !reply.parent).length : replies.length;
}

export const feedOrders = {
  active: { label: "最近活跃", score: post => post.lastActivityAt },
  newest: { label: "最新发布", score: post => post.publishedAt },
  replies: { label: "回复最多", score: replyCount },
  hot: { label: "近 7 天热门", score: post => post.recentParticipants },
};

export function orderPosts(posts, order, pinnedFirst = true) {
  const { score } = feedOrders[Object.hasOwn(feedOrders, order) ? order : "active"];
  return posts.map(post => ({post, rank:score(post) ?? 0})).sort((a,b) =>
    (pinnedFirst ? Number(Boolean(b.post.pinned)) - Number(Boolean(a.post.pinned)) : 0) ||
    // #306 精选帖排在普通帖子之前（置顶仍然最高）。
    Number(Boolean(b.post.featured)) - Number(Boolean(a.post.featured)) ||
    b.rank - a.rank || b.post.lastActivityAt - a.post.lastActivityAt ||
    b.post.publishedAt - a.post.publishedAt
  ).map(item => item.post);
}

export function homeHighlights(posts) {
  const letters = orderPosts(posts.filter(post => post.type === "letter" && post.author === "mentor"), "newest");
  const topics = orderPosts(posts.filter(post => post.type === "discussion"), "hot", false);
  const teacher = letters.find(post => !post.example) ?? letters[0];
  const popular = topics.find(post => !post.example && post.recentParticipants > 0)
    ?? topics.find(post => post.example);
  return [teacher, popular].filter(Boolean);
}
