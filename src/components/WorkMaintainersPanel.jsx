// 编辑页侧栏：维护者与交接（#237 第 05 项）
// 作者 / 管理员：查看维护者、邀请、移除、发起交接、撤回待处理请求。
// 维护者：查看维护者、退出维护。
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MAX_MAINTAINERS,
  canManageWork,
  requestKindLabel,
  requestStatusLabel,
  inviteWorkMaintainer,
  requestWorkTransfer,
  removeWorkMaintainer,
  withdrawWorkRequest,
  listWorkRequests,
  searchProfilesForWork,
} from '../services/workMaintainers.js';

const rowStyle = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  padding: '6px 0',
  fontSize: '13px',
  borderBottom: '1px dashed var(--ym-border)',
};

const inputStyle = {
  width: '100%',
  padding: '8px 10px',
  border: '1px solid var(--ym-border)',
  borderRadius: 'var(--ym-radius-sm)',
  fontSize: '13px',
  backgroundColor: 'var(--ym-bg-card)',
  color: 'var(--ym-text-primary)',
  boxSizing: 'border-box',
};

const mutedStyle = { fontSize: '12px', color: 'var(--ym-text-secondary)', lineHeight: 1.7 };

export function WorkMaintainersPanel({ work, userId, role, maintainers = [], onChanged, onLeft }) {
  const manage = canManageWork(role);
  const [requests, setRequests] = useState([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  // 交接需二次确认：先选人，再点确认
  const [transferTarget, setTransferTarget] = useState(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const loadRequests = useCallback(async () => {
    if (!manage) return;
    try {
      const list = await listWorkRequests(work.id);
      setRequests(list.filter((r) => r.status === 'pending'));
    } catch (e) {
      setError(e.message);
    }
  }, [manage, work.id]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const run = async (fn, okText) => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await fn();
      setMsg(okText);
      await loadRequests();
      onChanged?.();
      return true;
    } catch (e) {
      setError(e.message || '操作失败');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    setError('');
    setTransferTarget(null);
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const list = await searchProfilesForWork(query);
      const taken = new Set([work.user_id, ...maintainers.map((m) => m.user_id)]);
      setResults(list.filter((p) => p.id !== userId).map((p) => ({ ...p, isMember: taken.has(p.id) })));
      if (list.length === 0) setMsg('没有找到这个昵称的用户');
      else setMsg('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  };

  const pendingInviteIds = new Set(requests.filter((r) => r.kind === 'invite').map((r) => r.target_user_id));
  const pendingTransfer = requests.find((r) => r.kind === 'transfer');
  const slotsUsed = maintainers.length + requests.filter((r) => r.kind === 'invite').length;

  return (
    <div className="ym-section-block" data-testid="work-maintainers-panel">
      <h3 className="ym-section-title" style={{ margin: '0 0 8px' }}>维护者与交接</h3>
      <p style={mutedStyle}>
        共同维护者可以编辑作品内容、链接、媒体和部署，不能修改可见性或分组，也不能删除作品。
      </p>

      <div style={{ margin: '10px 0' }}>
        {maintainers.length === 0 ? (
          <p style={mutedStyle}>暂无共同维护者。</p>
        ) : (
          maintainers.map((m) => (
            <div key={m.user_id} style={rowStyle}>
              <Link to={`/user/${m.user_id}`} style={{ color: 'var(--ym-text-primary)', textDecoration: 'none' }}>
                {m.username || '未命名用户'}{m.user_id === userId ? '（我）' : ''}
              </Link>
              {manage && m.user_id !== userId && (
                <button
                  type="button"
                  className="ym-btn ym-btn-sm ym-btn-ghost"
                  disabled={busy}
                  onClick={() => run(() => removeWorkMaintainer(work.id, m.user_id), `已移除 ${m.username || '该用户'}`)}
                >
                  移除
                </button>
              )}
            </div>
          ))
        )}
      </div>

      {role === 'maintainer' && (
        <div style={{ marginTop: '10px' }}>
          {confirmLeave ? (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={mutedStyle}>退出后将不能再编辑这个作品。</span>
              <button
                type="button"
                className="ym-btn ym-btn-sm ym-btn-danger"
                disabled={busy}
                onClick={async () => {
                  const ok = await run(() => removeWorkMaintainer(work.id, userId), '已退出维护');
                  if (ok) onLeft?.();
                }}
              >
                确认退出
              </button>
              <button type="button" className="ym-btn ym-btn-sm" onClick={() => setConfirmLeave(false)}>取消</button>
            </div>
          ) : (
            <button type="button" className="ym-btn ym-btn-sm" onClick={() => setConfirmLeave(true)}>退出维护</button>
          )}
        </div>
      )}

      {manage && (
        <>
          {requests.length > 0 && (
            <div style={{ marginTop: '12px' }}>
              <div style={{ ...mutedStyle, fontWeight: 600 }}>等待对方回应</div>
              {requests.map((r) => (
                <div key={r.id} style={rowStyle}>
                  <span>
                    {requestKindLabel(r.kind)} · {r.target_name || '用户'} · {requestStatusLabel(r.status)}
                  </span>
                  <button
                    type="button"
                    className="ym-btn ym-btn-sm ym-btn-ghost"
                    disabled={busy}
                    onClick={() => run(() => withdrawWorkRequest(r.id), '已撤回')}
                  >
                    撤回
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleSearch} style={{ marginTop: '14px', display: 'flex', gap: '6px' }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按昵称查找用户"
              aria-label="按昵称查找用户"
              maxLength={30}
              style={inputStyle}
            />
            <button type="submit" className="ym-btn ym-btn-sm" disabled={searching || busy}>
              {searching ? '查找中' : '查找'}
            </button>
          </form>

          {results.map((p) => (
            <div key={p.id} style={rowStyle}>
              <span>{p.username}</span>
              <span style={{ display: 'flex', gap: '6px' }}>
                {p.isMember && p.id !== work.user_id ? (
                  <span style={mutedStyle}>已是维护者</span>
                ) : pendingInviteIds.has(p.id) ? (
                  <span style={mutedStyle}>已邀请</span>
                ) : (
                  <button
                    type="button"
                    className="ym-btn ym-btn-sm"
                    disabled={busy || slotsUsed >= MAX_MAINTAINERS || p.id === work.user_id}
                    onClick={() => run(() => inviteWorkMaintainer(work.id, p.id), `已向 ${p.username} 发出邀请，对方在个人中心接受后生效`)}
                  >
                    邀请维护
                  </button>
                )}
                {p.id !== work.user_id && (
                  <button
                    type="button"
                    className="ym-btn ym-btn-sm ym-btn-ghost"
                    disabled={busy || !!pendingTransfer}
                    onClick={() => setTransferTarget(p)}
                  >
                    交接给 TA
                  </button>
                )}
              </span>
            </div>
          ))}

          {slotsUsed >= MAX_MAINTAINERS && (
            <p style={mutedStyle}>维护者（含待接受邀请）已达 {MAX_MAINTAINERS} 人上限。</p>
          )}
          {pendingTransfer && (
            <p style={mutedStyle}>已有一条待接受的交接，撤回后才能发起新的交接。</p>
          )}

          {transferTarget && (
            <div
              role="alertdialog"
              aria-label="确认交接"
              style={{ marginTop: '10px', padding: '10px', border: '1px solid var(--ym-border)', borderRadius: 'var(--ym-radius-sm)' }}
            >
              <p style={{ fontSize: '13px', margin: '0 0 8px', lineHeight: 1.7 }}>
                把「{work.title}」交接给 <strong>{transferTarget.username}</strong>？对方接受后成为作者，
                你会转为共同维护者（之后可以自行退出），作品会移出你的分组。
              </p>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="ym-btn ym-btn-sm ym-btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    const name = transferTarget.username;
                    const ok = await run(() => requestWorkTransfer(work.id, transferTarget.id), `已向 ${name} 发出交接，对方在个人中心接受后生效`);
                    if (ok) setTransferTarget(null);
                  }}
                >
                  确认发起交接
                </button>
                <button type="button" className="ym-btn ym-btn-sm" onClick={() => setTransferTarget(null)}>取消</button>
              </div>
            </div>
          )}
        </>
      )}

      {msg && <div role="status" style={{ marginTop: '8px', fontSize: '12px', color: 'var(--ym-success)' }}>{msg}</div>}
      {error && <div role="alert" style={{ marginTop: '8px', fontSize: '12px', color: 'var(--ym-danger)' }}>{error}</div>}
    </div>
  );
}
