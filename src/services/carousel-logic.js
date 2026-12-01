export const initialCarouselNavigation = { trackIndex: 1, phase: 'ready', pendingIndex: null };

const mod = (value, total) => ((value % total) + total) % total;

// 轨道两头各放一张克隆；映射回从 0 开始的真实序号。
export function carouselDisplayIndex(trackIndex, total) {
  return total > 0 ? mod(trackIndex - 1, total) : 0;
}

export function carouselCoverSources(coverUrl, imageUrl) {
  // 与作品卡片一致，优先用封面，再用旧截图。相同地址不重复尝试。
  return [...new Set([coverUrl, imageUrl].filter((url) => typeof url === 'string').map((url) => url.trim()).filter(Boolean))];
}

function moveTo(trackIndex, total) {
  return {
    trackIndex,
    phase: trackIndex === 0 || trackIndex === total + 1 ? 'wrapping' : 'ready',
    pendingIndex: null,
  };
}

export function carouselNavigation(state, action) {
  const { type, total } = action;
  if (type === 'reset') return initialCarouselNavigation;
  if (total < 2) return state;

  if (type === 'wrapped') {
    if (state.phase !== 'wrapping' || state.trackIndex !== action.trackIndex) return state;
    return { ...state, trackIndex: carouselDisplayIndex(state.trackIndex, total) + 1, phase: 'snapping' };
  }

  if (type === 'resume') {
    if (state.phase !== 'snapping') return state;
    const { trackIndex, pendingIndex } = state;
    if (pendingIndex === null) return moveTo(trackIndex, total);
    // 紧接着的跨界仍从相邻克隆滑动；其余目标直接滑到真实卡片。
    if (trackIndex === 1 && pendingIndex === total - 1) return moveTo(0, total);
    if (trackIndex === total && pendingIndex === 0) return moveTo(total + 1, total);
    return moveTo(pendingIndex + 1, total);
  }

  if (type === 'dot') {
    if (action.index < 0 || action.index >= total) return state;
    if (state.phase === 'ready') return moveTo(action.index + 1, total);
    return { ...state, pendingIndex: action.index };
  }

  if (type === 'step' && (action.delta === -1 || action.delta === 1)) {
    if (state.phase === 'ready') return moveTo(state.trackIndex + action.delta, total);
    // 跨界期间保存用户最终想看的序号，不把轨道继续移出克隆。
    const index = state.pendingIndex ?? carouselDisplayIndex(state.trackIndex, total);
    return { ...state, pendingIndex: mod(index + action.delta, total) };
  }
  return state;
}
