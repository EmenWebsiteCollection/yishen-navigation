// src/hooks/useAuth.js
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../services/supabase.js';
import {
  createAuthSessionStore,
  isAnonymousAuthEnabled,
} from '../services/authSessionStore.js';

const sharedAuthStore = createAuthSessionStore({
  auth: supabase.auth,
  anonymousEnabled: isAnonymousAuthEnabled(import.meta?.env),
});

export function useAuth() {
  const [snapshot, setSnapshot] = useState(() => sharedAuthStore.getSnapshot());

  useEffect(() => {
    setSnapshot(sharedAuthStore.getSnapshot());
    return sharedAuthStore.subscribe(setSnapshot);
  }, []);

  const refreshAnonymous = useCallback(() => sharedAuthStore.refreshAnonymous(), []);
  const signInAnonymously = useCallback(() => sharedAuthStore.signInAnonymously(), []);

  return {
    user: snapshot.user,
    loading: snapshot.loading,
    isAnonymous: snapshot.isAnonymous,
    refreshAnonymous,
    signInAnonymously,
  };
}
