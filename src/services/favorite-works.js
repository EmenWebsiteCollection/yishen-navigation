// 保留本人的收藏数量；关联作品不可读时只记数量，不保留作品资料或链接。
export const summarizeFavoriteWorks = (rows, mapWork) => {
  const items = [];
  let unavailableCount = 0;
  for (const row of rows ?? []) {
    const related = row.works;
    const work = Array.isArray(related) ? (related.length === 1 ? related[0] : null) : related;
    if (typeof work?.id !== 'string' || !work.id) {
      unavailableCount += 1;
      continue;
    }
    items.push({ favorite_id: row.id, favorited_at: row.created_at, work: mapWork(work) });
  }
  return { items, unavailableCount };
};

// 只允许当前的读取更新界面；取消收藏成功时可作废并发的旧读取。
export const createFavoriteReadCoordinator = () => {
  let active = null;
  return {
    begin(userId) {
      active = { userId };
      return active;
    },
    settle(request) {
      if (active !== request) return false;
      active = null;
      return true;
    },
    discardPendingFor(userId) {
      if (active?.userId !== userId) return false;
      active = null;
      return true;
    },
    clear() {
      active = null;
    },
  };
};
