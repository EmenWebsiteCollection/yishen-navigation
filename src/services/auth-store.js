// src/services/auth-store.js
// Issue #259：全局共享认证状态协调器（去重并发初始化、单订阅、匿名登录失败降级）
// 纯工厂模块，不直接依赖浏览器/Vite 环境，便于 Node 单元测试。

export function checkIsAnonymous(user) {
  if (!user) return false;
  return user.is_anonymous === true || user.app_metadata?.provider === 'anonymous';
}

export function createAuthStore(
  authClient,
  { allowAnonymous = true, onWarn = (msg, detail) => console.warn(msg, detail) } = {}
) {
  let state = {
    user: null,
    loading: true,
    isAnonymous: false,
  };

  let initialized = false;
  let initPromise = null;
  let anonPromise = null;
  let anonymousUnavailable = !allowAnonymous;
  let anonymousWarned = false;
  let authSubscription = null;
  const listeners = new Set();

  const emit = () => {
    const snap = state;
    listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // 忽略单个订阅者异常，避免影响其他订阅者
      }
    });
  };

  const setState = (next) => {
    if (
      state.user === next.user &&
      state.loading === next.loading &&
      state.isAnonymous === next.isAnonymous
    ) {
      return;
    }
    state = next;
    emit();
  };

  const setUserState = (user, loading = false) => {
    setState({
      user: user || null,
      loading,
      isAnonymous: checkIsAnonymous(user),
    });
  };

  const warnAnonOnce = (label, detail) => {
    if (anonymousWarned) return;
    anonymousWarned = true;
    if (typeof onWarn === 'function') onWarn(label, detail);
  };

  const signInAnonymously = async () => {
    if (anonymousUnavailable || !authClient?.signInAnonymously) {
      return null;
    }
    if (anonPromise) return anonPromise;

    anonPromise = (async () => {
      try {
        const { data, error } = await authClient.signInAnonymously();
        if (error) {
          anonymousUnavailable = true;
          warnAnonOnce('匿名登录失败，已降级为普通游客模式:', error.message);
          return null;
        }
        return data?.user || null;
      } catch (err) {
        anonymousUnavailable = true;
        warnAnonOnce('匿名登录异常，已降级为普通游客模式:', err?.message || err);
        return null;
      } finally {
        anonPromise = null;
      }
    })();

    return anonPromise;
  };

  const ensureAuthListener = () => {
    if (authSubscription || !authClient?.onAuthStateChange) return;
    const result = authClient.onAuthStateChange(async (event, session) => {
      const newUser = session?.user || null;
      setUserState(newUser, false);

      if (!newUser && event === 'SIGNED_OUT' && !anonymousUnavailable) {
        const anonymousUser = await signInAnonymously();
        if (anonymousUser) {
          setUserState(anonymousUser, false);
        }
      }
    });
    authSubscription = result?.data?.subscription || null;
  };

  const ensureInitialized = async () => {
    ensureAuthListener();
    if (initialized) return state;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        const { data: sessionData } = await authClient.getSession();
        let currentUser = sessionData?.session?.user || null;

        if (!currentUser && !anonymousUnavailable) {
          currentUser = await signInAnonymously();
        }

        setUserState(currentUser, false);
        initialized = true;
        return state;
      } catch (error) {
        if (typeof onWarn === 'function') {
          onWarn('Auth 初始化失败:', error?.message || error);
        }
        setUserState(null, false);
        initialized = true;
        return state;
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  };

  const refreshAnonymous = async () => {
    ensureAuthListener();
    try {
      const { data } = await authClient.getSession();
      const currentUser = data?.session?.user || null;
      if (currentUser) {
        setUserState(currentUser, false);
        return currentUser;
      }
      if (!anonymousUnavailable) {
        const anonymousUser = await signInAnonymously();
        if (anonymousUser) {
          setUserState(anonymousUser, false);
          return anonymousUser;
        }
      }
      setUserState(null, false);
      return null;
    } catch {
      return null;
    }
  };

  const subscribe = (listener) => {
    listeners.add(listener);
    ensureAuthListener();
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => state;

  const destroy = () => {
    authSubscription?.unsubscribe?.();
    authSubscription = null;
    listeners.clear();
    initialized = false;
    initPromise = null;
    anonPromise = null;
  };

  return {
    getSnapshot,
    subscribe,
    ensureInitialized,
    refreshAnonymous,
    signInAnonymously,
    destroy,
  };
}
