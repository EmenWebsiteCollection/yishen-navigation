// src/hooks/useAuth.js
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../services/supabase.js';
import { createAuthStore } from '../services/auth-store.js';

const allowAnonymous = import.meta.env?.VITE_ANONYMOUS_AUTH_ENABLED !== '0';
const sharedAuthStore = createAuthStore(supabase.auth, { allowAnonymous });

export function useAuth() {
  const [authState, setAuthState] = useState(() => sharedAuthStore.getSnapshot());

  useEffect(() => {
    const unsubscribe = sharedAuthStore.subscribe(setAuthState);
    setAuthState(sharedAuthStore.getSnapshot());
    sharedAuthStore.ensureInitialized();
    return unsubscribe;
  }, []);

  const refreshAnonymous = useCallback(() => sharedAuthStore.refreshAnonymous(), []);
  const signInAnonymously = useCallback(() => sharedAuthStore.signInAnonymously(), []);

  return {
    user: authState.user,
    loading: authState.loading,
    isAnonymous: authState.isAnonymous,
    refreshAnonymous,
    signInAnonymously,
  };
}