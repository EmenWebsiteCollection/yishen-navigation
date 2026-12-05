// 个人中心「维护与交接」里的认领部分（#237 第 05 项 PR 2）
// - 等我处理的认领：别人认领我名下的作品，我可以同意或交给站务审核
// - 我的认领申请：进度、站务理由、撤回
// - 站务待办（仅管理员）：查看证据并裁决
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CLAIM_DECISIONS,
  CLAIM_OWNER_WAIT_DAYS,
  claimStatusText,
  listWorkClaims,
  listPendingClaimsForReview,
  respondWorkClaim,
  decideWorkClaim,
  withdrawWorkRequest,
} from '../services/workMaintainers.js';

const cardStyle = {
  padding: '12px 14px',
  marginBottom: '10px',
  backgroundColor: 'var(--ym-bg-card)',
  borderRadius: 'var(--ym-radius-md)',
  border: '1px solid var(--ym-border)',
  fontSize: '14px',
  lineHeight: 1.7,
};
const headStyle = {
  fontFamily: 'var(--ym-font-display)',
  fontSize: '16px',
  color: 'var(--ym-text-primary)',
  margin: '18px 0 10px',
};
const emptyStyle = { fontSize: '13px', color: 'var(--ym-text-secondary)', margin: '0 0 8px' };
const metaStyle = { fontSize: '12px', color: 'var(--ym-text-muted)' };
const evidenceStyle = {
  margin: '6px 0',
  padding: '8px 10px',
  backgroundColor: 'var(--ym-bg-subtle)',
  borderRadius: 'var(--ym-radius-sm)',
  fontSize: '13px',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
};
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '');
const workLink = (c) => <Link to={`/website/${c.work_id}`} style={{ color: 'var(--ym-accent)' }}>「{c.work_title}」</Link>;

/** 等作者回应的认领数（个人中心角标用） */
export const countClaimsAwaitingOwner = (claims, userId) =>
  claims.filter((c) => c.status === 'pending' && c.owner_id === userId && !c.owner_response).length;

function ReviewCard({ claim, busy, onDecide }) {
  const [note, setNote] = useState('');
  const [keepOriginal, setKeepOriginal] = useState(true);
  return (
    <div style={cardStyle}>
      <div>
        {claim.requester_name || '用户'} 认领 {workLink(claim)}（现作者：{claim.owner_name || '账号不可用'}）
      </div>
      <div style={metaStyle}>
        {fmt(claim.created_at)} 提交 ·{' '}
        {claim.owner_response === 'declined'
          ? '作者不同意'
          : claim.ready_for_review ? `作者 ${CLAIM_OWNER_WAIT_DAYS} 天未回应` : `仍在作者回应期（${CLAIM_OWNER_WAIT_DAYS} 天）`}
      </div>
      <div style={evidenceStyle}>{claim.evidence}</div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        maxLength={500}
        placeholder="处理理由（必填，申请人可以看到）"
        aria-label="处理理由"
        style={{ width: '100%', boxSizing: 'border-box', padding: '6px 8px', fontSize: '13px', border: '1px solid var(--ym-border)', borderRadius: 'var(--ym-radius-sm)', backgroundColor: 'var(--ym-bg-card)', color: 'var(--ym-text-primary)' }}
      />
      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', margin: '4px 0' }}>
        <input type="checkbox" checked={keepOriginal} onChange={(e) => setKeepOriginal(e.target.checked)} />
        转为作者时保留原上传者为维护者
      </label>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {CLAIM_DECISIONS.map((d) => (
          <button
            key={d.id}
            type="button"
            className={'ym-btn ym-btn-sm' + (d.id === 'reject' ? ' ym-btn-ghost' : d.id === 'owner' ? ' ym-btn-primary' : '')}
            disabled={busy}
            onClick={() => onDecide(claim, d.id, note, keepOriginal)}
          >
            {d.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function WorkClaimsSection({ userId, isAdmin = false, onPendingChange }) {
  const [claims, setClaims] = useState([]);
  const [queue, setQueue] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const [mine, review] = await Promise.all([
        listWorkClaims(),
        isAdmin ? listPendingClaimsForReview() : Promise.resolve([]),
      ]);
      setClaims(mine);
      setQueue(review);
      onPendingChange?.(countClaimsAwaitingOwner(mine, userId));
    } catch (e) {
      setError(e.message || '读取认领失败');
    }
  }, [isAdmin, userId, onPendingChange]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (id, fn, okText) => {
    setBusyId(id);
    setError('');
    setMsg('');
    try {
      await fn();
      setMsg(okText);
      await load();
    } catch (e) {
      setError(e.message || '操作失败');
    } finally {
      setBusyId(null);
    }
  };

  const onMyWorks = claims.filter((c) => c.owner_id === userId && c.requester_id !== userId && c.status === 'pending');
  const mine = claims.filter((c) => c.requester_id === userId);
  // 按处理优先级排：作者已拒绝或超过等待期的在前
  const sortedQueue = [...queue].sort((a, b) => Number(b.ready_for_review) - Number(a.ready_for_review));

  return (
    <div data-testid="work-claims-section">
      {msg && <div role="status" style={{ fontSize: '13px', color: 'var(--ym-success)', margin: '8px 0' }}>{msg}</div>}
      {error && <div role="alert" style={{ fontSize: '13px', color: 'var(--ym-danger)', margin: '8px 0' }}>{error}</div>}

      <h3 style={headStyle}>别人认领我的作品（{onMyWorks.length}）</h3>
      {onMyWorks.length === 0 ? <p style={emptyStyle}>没有待处理的认领。</p> : onMyWorks.map((c) => (
        <div key={c.id} style={cardStyle}>
          <div>{c.requester_name || '用户'} 申请认领 {workLink(c)}</div>
          <div style={metaStyle}>{fmt(c.created_at)} 提交</div>
          <div style={evidenceStyle}>{c.evidence}</div>
          {c.owner_response === 'declined' ? (
            <div style={metaStyle}>你已不同意，等待站务审核。</div>
          ) : (
            <>
              <div style={metaStyle}>
                同意后对方成为作者，你转为共同维护者（之后可以自行退出）。不同意则交给站务审核；
                {CLAIM_OWNER_WAIT_DAYS} 天内不处理也会进入站务审核。
              </div>
              <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                <button
                  type="button"
                  className="ym-btn ym-btn-sm ym-btn-primary"
                  disabled={busyId === c.id}
                  onClick={() => act(c.id, () => respondWorkClaim(c.id, true), `已同意，${c.requester_name || '对方'} 现在是作者`)}
                >
                  同意
                </button>
                <button
                  type="button"
                  className="ym-btn ym-btn-sm"
                  disabled={busyId === c.id}
                  onClick={() => act(c.id, () => respondWorkClaim(c.id, false), '已交给站务审核')}
                >
                  不同意
                </button>
              </div>
            </>
          )}
        </div>
      ))}

      <h3 style={headStyle}>我的认领申请（{mine.length}）</h3>
      {mine.length === 0 ? (
        <p style={emptyStyle}>没有认领申请。在别人上传的作品详情页可以申请认领。</p>
      ) : mine.map((c) => (
        <div key={c.id} style={cardStyle}>
          <div>认领 {workLink(c)} · {claimStatusText(c)}</div>
          <div style={metaStyle}>
            {fmt(c.created_at)} 提交{c.decided_at ? ` · ${fmt(c.decided_at)} 处理` : ''}
          </div>
          {c.decision_note && <div style={{ fontSize: '13px' }}>站务理由：{c.decision_note}</div>}
          {c.status === 'pending' && (
            <button
              type="button"
              className="ym-btn ym-btn-sm ym-btn-ghost"
              disabled={busyId === c.id}
              onClick={() => act(c.id, () => withdrawWorkRequest(c.id), '已撤回认领申请')}
              style={{ marginTop: '6px' }}
            >
              撤回
            </button>
          )}
        </div>
      ))}

      {isAdmin && (
        <>
          <h3 style={headStyle}>站务待办：认领审核（{queue.length}）</h3>
          {sortedQueue.length === 0 ? <p style={emptyStyle}>没有待审核的认领。</p> : sortedQueue.map((c) => (
            <ReviewCard
              key={c.id}
              claim={c}
              busy={busyId === c.id}
              onDecide={(claim, decision, note, keep) => act(
                claim.id,
                () => decideWorkClaim(claim.id, decision, note, keep),
                decision === 'reject' ? '已驳回' : decision === 'owner' ? '已转为作者' : '已加为维护者',
              )}
            />
          ))}
        </>
      )}
    </div>
  );
}
