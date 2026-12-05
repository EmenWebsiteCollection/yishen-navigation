// 个人中心「维护与交接」（#237 第 05 项）
// 主站没有通知系统，这里是收到邀请 / 交接的唯一提醒入口。
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  classifyRequest,
  requestKindLabel,
  requestStatusLabel,
  respondWorkRequest,
  withdrawWorkRequest,
  listWorkRequests,
  listMyMaintainedWorks,
  removeWorkMaintainer,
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
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '');

function describe(req, userId) {
  const work = <Link to={`/website/${req.work_id}`} style={{ color: 'var(--ym-accent)' }}>「{req.work_title}」</Link>;
  if (req.target_user_id === userId) {
    return req.kind === 'transfer'
      ? <>{req.requester_name || '作者'} 想把 {work} 交接给你，接受后你将成为作者，对方转为共同维护者。</>
      : <>{req.requester_name || '作者'} 邀请你共同维护 {work}。</>;
  }
  return req.kind === 'transfer'
    ? <>你把 {work} 交接给 {req.target_name || '对方'}</>
    : <>你邀请 {req.target_name || '对方'} 共同维护 {work}</>;
}

export function WorkRequestsInbox({ userId, onPendingChange }) {
  const [requests, setRequests] = useState([]);
  const [maintained, setMaintained] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [reqs, works] = await Promise.all([listWorkRequests(), listMyMaintainedWorks()]);
      setRequests(reqs);
      setMaintained(works);
      onPendingChange?.(reqs.filter((r) => classifyRequest(r, userId) === 'incoming').length);
    } catch (e) {
      setError(e.message || '读取失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [userId, onPendingChange]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (id, fn, okText) => {
    setBusyId(id);
    setError('');
    setMsg('');
    try {
      const result = await fn();
      setMsg(result === 'expired' ? '该请求已过期' : okText);
      await load();
    } catch (e) {
      setError(e.message || '操作失败');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <p style={emptyStyle}>加载中…</p>;

  const incoming = requests.filter((r) => classifyRequest(r, userId) === 'incoming');
  const outgoing = requests.filter((r) => classifyRequest(r, userId) === 'outgoing');
  const history = requests.filter((r) => classifyRequest(r, userId) === 'history').slice(0, 10);

  return (
    <div data-testid="work-requests-inbox">
      {msg && <div role="status" style={{ fontSize: '13px', color: 'var(--ym-success)', marginBottom: '8px' }}>{msg}</div>}
      {error && (
        <div role="alert" style={{ fontSize: '13px', color: 'var(--ym-danger)', marginBottom: '8px' }}>
          {error} <button type="button" className="ym-btn ym-btn-sm" onClick={load}>重试</button>
        </div>
      )}

      <h3 style={{ ...headStyle, marginTop: 0 }}>等我回应（{incoming.length}）</h3>
      {incoming.length === 0 ? <p style={emptyStyle}>没有待回应的邀请或交接。</p> : incoming.map((r) => (
        <div key={r.id} style={cardStyle}>
          <div>{describe(r, userId)}</div>
          <div style={{ fontSize: '12px', color: 'var(--ym-text-muted)' }}>
            {requestKindLabel(r.kind)} · {fmt(r.created_at)} 发出 · {fmt(r.expires_at)} 前有效
          </div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <button
              type="button"
              className="ym-btn ym-btn-sm ym-btn-primary"
              disabled={busyId === r.id}
              onClick={() => act(r.id, () => respondWorkRequest(r.id, true), r.kind === 'transfer' ? '已接受交接，你现在是作者' : '已接受，你现在可以编辑这个作品')}
            >
              接受
            </button>
            <button
              type="button"
              className="ym-btn ym-btn-sm"
              disabled={busyId === r.id}
              onClick={() => act(r.id, () => respondWorkRequest(r.id, false), '已拒绝')}
            >
              拒绝
            </button>
          </div>
        </div>
      ))}

      <h3 style={headStyle}>我参与维护的作品（{maintained.length}）</h3>
      {maintained.length === 0 ? <p style={emptyStyle}>还没有参与维护的作品。</p> : maintained.map((w) => (
        <div key={w.id} style={{ ...cardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <span>
            <Link to={`/website/${w.id}`} style={{ color: 'var(--ym-text-primary)' }}>{w.title}</Link>
            <span style={{ fontSize: '12px', color: 'var(--ym-text-muted)' }}>
              {' '}· 作者 {w.owner_name || '未知'}{w.visibility === 'private' ? ' · 私密' : ''}
            </span>
          </span>
          <span style={{ display: 'flex', gap: '6px' }}>
            <Link to={`/website/${w.id}/edit`} className="ym-btn ym-btn-sm">编辑</Link>
            <button
              type="button"
              className="ym-btn ym-btn-sm ym-btn-ghost"
              disabled={busyId === w.id}
              onClick={() => act(w.id, () => removeWorkMaintainer(w.id, userId), `已退出「${w.title}」的维护`)}
            >
              退出维护
            </button>
          </span>
        </div>
      ))}

      <h3 style={headStyle}>我发出的（{outgoing.length}）</h3>
      {outgoing.length === 0 ? <p style={emptyStyle}>没有等待对方回应的请求。可以在作品编辑页邀请维护者或发起交接。</p> : outgoing.map((r) => (
        <div key={r.id} style={{ ...cardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <span>{describe(r, userId)} · {requestStatusLabel(r.status)}</span>
          <button
            type="button"
            className="ym-btn ym-btn-sm ym-btn-ghost"
            disabled={busyId === r.id}
            onClick={() => act(r.id, () => withdrawWorkRequest(r.id), '已撤回')}
          >
            撤回
          </button>
        </div>
      ))}

      {history.length > 0 && (
        <>
          <h3 style={headStyle}>最近处理</h3>
          {history.map((r) => (
            <div key={r.id} style={{ ...cardStyle, fontSize: '13px', color: 'var(--ym-text-secondary)' }}>
              {describe(r, userId)} · {requestStatusLabel(r.status === 'pending' ? 'expired' : r.status)} · {fmt(r.decided_at || r.expires_at)}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
