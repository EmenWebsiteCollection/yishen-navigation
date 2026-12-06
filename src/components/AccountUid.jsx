import { useEffect, useState } from 'react';
import { supabase } from '../services/supabase.js';

export function AccountUid({ variant = 'default' }) {
  const [uid, setUid] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      setError(false);
      try {
        const { data, error: failure } = await supabase.rpc('my_account_numbers')
          .abortSignal(controller.signal).maybeSingle();
        if (controller.signal.aborted) return;
        if (failure || !/^\d{7}$/.test(data?.uid)) setError(true);
        else setUid(data.uid);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    read();
    return () => controller.abort();
  }, [attempt]);

  if (variant === 'pill') {
    return (
      <span className="ym-space-uid-pill" title="仅本人可见的 7 位依门 UID">
        <span>依门 UID</span>
        <strong>{uid || (error ? '暂不可读' : '加载中…')}</strong>
        {error && (
          <button
            type="button"
            className="ym-space-uid-retry"
            onClick={() => setAttempt((value) => value + 1)}
          >
            重试
          </button>
        )}
      </span>
    );
  }

  return (
    <div>
      <p>依门 UID <strong>{uid || (error ? '暂时无法读取' : '加载中…')}</strong></p>
      {error && <button type="button" onClick={() => setAttempt((value) => value + 1)}>重试 UID</button>}
    </div>
  );
}
