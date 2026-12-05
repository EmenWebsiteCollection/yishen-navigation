// 作品详情页「这是我的作品？申请认领」（#237 第 05 项 PR 2）
// 非作者的正式账号可提交认领；已有申请时显示进度。
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CLAIM_OWNER_WAIT_DAYS,
  CLAIM_COOLDOWN_DAYS,
  claimStatusText,
  validateClaimEvidence,
  requestWorkClaim,
  withdrawWorkRequest,
  listWorkClaims,
} from '../services/workMaintainers.js';

const linkBtn = {
  background: 'none',
  border: 'none',
  padding: '4px 0',
  fontSize: '13px',
  color: 'var(--ym-text-secondary)',
  textDecoration: 'underline',
  cursor: 'pointer',
};

export function ClaimWorkEntry({ workId, userId }) {
  const [claim, setClaim] = useState(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await listWorkClaims(workId);
      setClaim(list.find((c) => c.requester_id === userId) || null);
    } catch {
      setClaim(null);
    }
  }, [workId, userId]);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    const err = validateClaimEvidence(text);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await requestWorkClaim(workId, text);
      setOpen(false);
      setText('');
      setMsg('已提交认领申请。作者可以直接同意；作者不同意或 7 天内没有回应时，由站务审核。');
      await load();
    } catch (e2) {
      setError(e2.message || '提交失败');
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    setError('');
    try {
      await withdrawWorkRequest(claim.id);
      setMsg('已撤回认领申请');
      await load();
    } catch (e2) {
      setError(e2.message || '撤回失败');
    } finally {
      setBusy(false);
    }
  };

  const pending = claim?.status === 'pending';
  // 驳回后冷却期内显示结果；过了冷却期可以重新申请
  const coolingDown = claim?.status === 'rejected'
    && Date.now() - new Date(claim.decided_at).getTime() < CLAIM_COOLDOWN_DAYS * 86400000;

  return (
    <div data-testid="claim-work-entry" style={{ width: '100%', fontSize: '13px' }}>
      {pending || coolingDown ? (
        <div style={{ color: 'var(--ym-text-secondary)', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <span>我的认领申请：{claimStatusText(claim)}</span>
          {claim.status === 'rejected' && claim.decision_note && <span>（理由：{claim.decision_note}）</span>}
          {pending && (
            <button type="button" style={linkBtn} disabled={busy} onClick={withdraw}>撤回申请</button>
          )}
          <Link to="/profile?tab=maintain" style={{ color: 'var(--ym-accent)' }}>查看详情</Link>
        </div>
      ) : !open ? (
        <button type="button" style={linkBtn} onClick={() => { setOpen(true); setMsg(''); }}>
          这是我的作品？申请认领
        </button>
      ) : (
        <form
          onSubmit={submit}
          style={{ marginTop: '6px', padding: '12px', border: '1px solid var(--ym-border)', borderRadius: 'var(--ym-radius-sm)', backgroundColor: 'var(--ym-bg-card)' }}
        >
          <label htmlFor={`claim-${workId}`} style={{ display: 'block', marginBottom: '6px', color: 'var(--ym-text-primary)' }}>
            说明你和这个作品的关系，并附上能证明的链接（如原站点作者信息、仓库提交记录）
          </label>
          <textarea
            id={`claim-${workId}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            maxLength={2000}
            style={{ width: '100%', boxSizing: 'border-box', padding: '8px', fontSize: '13px', border: '1px solid var(--ym-border)', borderRadius: 'var(--ym-radius-sm)', backgroundColor: 'var(--ym-bg-card)', color: 'var(--ym-text-primary)' }}
          />
          <p style={{ margin: '6px 0', color: 'var(--ym-text-muted)', lineHeight: 1.6 }}>
            说明和证据只给当前作者和站务看。作者可以直接同意；作者不同意或 {CLAIM_OWNER_WAIT_DAYS} 天内没有回应时，由站务审核。
          </p>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="submit" className="ym-btn ym-btn-sm ym-btn-primary" disabled={busy}>{busy ? '提交中…' : '提交认领'}</button>
            <button type="button" className="ym-btn ym-btn-sm" onClick={() => { setOpen(false); setError(''); }}>取消</button>
          </div>
        </form>
      )}
      {msg && <div role="status" style={{ marginTop: '4px', color: 'var(--ym-success)' }}>{msg}</div>}
      {error && <div role="alert" style={{ marginTop: '4px', color: 'var(--ym-danger)' }}>{error}</div>}
    </div>
  );
}
