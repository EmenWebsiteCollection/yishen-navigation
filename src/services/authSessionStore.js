// src/services/authSessionStore.js
// 共享游客认证初始化与会话状态存储（#259）：
// - 同一页面多个组件消费认证状态时共享一次初始化任务与订阅，避免并发/重复挂载触发重复请求。
// - 遵守匿名认证配置（默认关闭，仅在显式开启时尝试匿名登录）；配置关闭或初始化失败时安全降级为游客浏览。

export const checkIsAnonymousUser = (user) => {
  if (!user) return false;
  return user.is_anonymous === true || user.app_metadata?.provider === 'anonymous';
};

export const isAnonymousAuthEnabled = (env = {}) => {
  const raw = env?.VITE_ANONYMOUS_AUTH_ENABLED ?? env?.VITE_ENABLE_ANONYMOUS_AUTH;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
  }
  return false;
};

/**
 * 创建一个可复用的共享认证会话 store（支持测试注入桩 auth 客户端与配置）。
 */
export const createAuthSessionStore = ({
  auth,
  anonymousEnabled = false,
  logger = console,
} = {}) => {
  let state = {
    user: null,
    loading: true,
    isAnonymous: false,
    degraded: false,
  };

  let initPromise = null;
  let initialized = false;
  let anonymousPromise = null;
  let anonymousUnavailable = false;
  let anonymousWarned = false;
  let authSubscription = null;
  const listeners = new Set();

  const emit = () => {
    const snapshot = { ...state };
    for (const listener of listeners) {
      listener(snapshot);
    }
  };

  const setState = (patch) => {
    const next = { ...state, ...patch };
    if (
      next.user === state.user &&
      next.loading === state.loading &&
      next.isAnonymous === state.isAnonymous &&
      next.degraded === state.degraded
    ) {
      return;
    }
    state = next;
    emit();
  };

  const warnAnonymousOnce = (prefix, message) => {
    if (anonymousWarned) return;
    anonymousWarned = true;
    logger?.warn?.(prefix, message);
  };

  const signInAnonymously = async () => {
    if (!anonymousEnabled || anonymousUnavailable || typeof auth?.signInAnonymously !== 'function') {
      return null;
    }
    if (anonymousPromise) return anonymousPromise;

    anonymousPromise = (async () => {
      try {
        const { data, error } = await auth.signInAnonymously();
        if (error) {
          anonymousUnavailable = true;
          warnAnonymousOnce('匿名登录失败，已降级为游客浏览:', error.message || String(error));
          return null;
        }
        return data?.user || null;
      } catch (err) {
        anonymousUnavailable = true;
        warnAnonymousOnce('匿名登录异常，已降级为游客浏览:', err?.message || String(err));
        return null;
      } finally {
        anonymousPromise = null;
      }
    })();

    return anonymousPromise;
  };

  const ensureAuthSubscription = () => {
    if (authSubscription || typeof auth?.onAuthStateChange !== 'function') return;
    const result = auth.onAuthStateChange(async (event, session) => {
      const newUser = session?.user || null;
      if (newUser) {
        initialized = true;
        setState({
          user: newUser,
          isAnonymous: checkIsAnonymousUser(newUser),
          loading: false,
          degraded: false,
        });
        return;
      }

      if (event === 'SIGNED_OUT') {
        initialized = true;
        setState({
          user: null,
          isAnonymous: false,
          loading: false,
          degraded: false,
        });
        if (anonymousEnabled && !anonymousUnavailable) {
          const anonymousUser = await signInAnonymously();
          if (anonymousUser && !state.user) {
            setState({
              user: anonymousUser,
              isAnonymous: true,
              loading: false,
              degraded: false,
            });
          }
        }
        return;
      }

      setState({
        user: null,
        isAnonymous: false,
        loading: false,
      });
    });

    authSubscription = result?.data?.subscription || null;
  };

  const ensureInitialized = async () => {
    if (initialized) return { ...state };
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        setState({ loading: true });
        if (typeof auth?.getSession !== 'function') {
          initialized = true;
          setState({ user: null, isAnonymous: false, loading: false, degraded: true });
          return { ...state };
        }

        const sessionResult = await auth.getSession();
        if (sessionResult?.error) {
          throw sessionResult.error;
        }

        let currentUser = sessionResult?.data?.session?.user || null;
        if (!currentUser && anonymousEnabled && !anonymousUnavailable) {
          currentUser = await signInAnonymously();
        }

        initialized = true;
        if (currentUser) {
          setState({
            user: currentUser,
            isAnonymous: checkIsAnonymousUser(currentUser),
            loading: false,
            degraded: false,
          });
        } else {
          setState({
            user: null,
            isAnonymous: false,
            loading: false,
            degraded: anonymousUnavailable,
          });
        }
        return { ...state };
      } catch (err) {
        logger?.error?.('Auth 初始化失败，已降级为游客浏览:', err?.message || String(err));
        // 标记为已降级完成首屏，允许后续显式刷新或事件恢复，不阻塞页面
        initialized = true;
        setState({
          user: null,
          isAnonymous: false,
          loading: false,
          degraded: true,
        });
        return { ...state };
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  };

  const refreshAnonymous = async () => {
    // 显式刷新允许从降级状态恢复
    initialized = false;
    anonymousUnavailable = false;
    return ensureInitialized();
  };

  const subscribe = (listener) => {
    listeners.add(listener);
    ensureAuthSubscription();
    ensureInitialized();
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && authSubscription) {
        authSubscription.unsubscribe?.();
        authSubscription = null;
      }
    };
  };

  const getSnapshot = () => ({ ...state });

  return {
    getSnapshot,
    subscribe,
    ensureInitialized,
    refreshAnonymous,
    signInAnonymously,
  };
};
