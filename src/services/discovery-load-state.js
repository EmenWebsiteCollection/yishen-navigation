// 发现页请求状态：仅当前请求可提交结果，空态必须等当前入口成功返回后显示。
export const initialDiscoveryState = { key: null, id: 0, works: [], seen: [], loading: true, error: null, append: false };

export const discoveryLoadReducer = (state, action) => {
  if (action.type === 'invalidate') return { ...state, id: action.id };
  if (action.type === 'start') {
    const keep = action.append && state.key === action.key;
    return { ...state, key: action.key, id: action.id, loading: true, error: null, append: keep,
      works: keep ? state.works : [], seen: keep ? state.seen : [] };
  }
  if (action.id !== state.id) return state;
  if (action.type === 'success') {
    return { ...state, loading: false, error: null,
      works: state.append ? [...state.works, ...action.works] : action.works,
      seen: [...state.seen, ...action.works.map((work) => work.id)] };
  }
  if (action.type === 'failure') return { ...state, loading: false, error: action.error };
  return state;
};

export const discoveryView = (state, key) => {
  if (state.key !== key || (state.loading && state.works.length === 0)) return 'loading';
  if (state.error) return 'error';
  return state.works.length === 0 ? 'empty' : 'results';
};
