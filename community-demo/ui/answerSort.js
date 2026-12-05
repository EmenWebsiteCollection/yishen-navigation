// #305 帖子页问答回答的排列。groups 按发布时间先后传入（服务端按时间返回回复）。
// 已采纳的回答在两种排序下都排在最前；「按有用」再按有用数从多到少，数量相同保持发布时间先后。
export const answerOrders = {helpful:"按有用", time:"按时间"};

export function orderAnswers(groups, acceptedId, order = "helpful") {
  const rank = groups.map((group, index) => ({group, index}));
  rank.sort((a, b) => {
    const accepted = Number(b.group.root.id === acceptedId) - Number(a.group.root.id === acceptedId);
    if (accepted) return accepted;
    if (order === "helpful") {
      const helpful = (b.group.root.helpfulCount || 0) - (a.group.root.helpfulCount || 0);
      if (helpful) return helpful;
    }
    return a.index - b.index;
  });
  return rank.map(item => item.group);
}
