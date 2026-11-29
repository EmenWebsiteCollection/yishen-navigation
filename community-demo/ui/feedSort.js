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

export function orderPosts(posts, order) {
  const { score } = feedOrders[Object.hasOwn(feedOrders, order) ? order : "active"];
  return posts.map(post => ({post, rank:score(post) ?? 0})).sort((a,b) =>
    Number(Boolean(b.post.pinned)) - Number(Boolean(a.post.pinned)) ||
    b.rank - a.rank || b.post.lastActivityAt - a.post.lastActivityAt ||
    b.post.publishedAt - a.post.publishedAt
  ).map(item => item.post);
}
