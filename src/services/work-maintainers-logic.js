// 作品共同维护与交接（#237 第 05 项）的纯逻辑。
// 与 supabase/migrations/20261205000100_work_maintainers.sql 中的 RPC 规则一一对应：
// 本地示例数据模式（mockSupabase）直接调用这里的函数，测试也覆盖这里。

export const MAX_MAINTAINERS = 5;
export const REQUEST_TTL_DAYS = 14;
// 认领：作者回应等待期、驳回后冷却期、说明长度
export const CLAIM_OWNER_WAIT_DAYS = 7;
export const CLAIM_COOLDOWN_DAYS = 14;
export const CLAIM_EVIDENCE_MIN = 10;
export const CLAIM_EVIDENCE_MAX = 2000;
export const CLAIM_NOTE_MAX = 500;

export const CLAIM_DECISIONS = [
  { id: 'owner', label: '转为作者' },
  { id: 'maintainer', label: '加为维护者' },
  { id: 'reject', label: '驳回' },
];

/** 认领申请在申请人眼中的状态说明 */
export function claimStatusText(claim) {
  if (!claim) return '';
  if (claim.status === 'pending') {
    return claim.owner_response === 'declined' ? '作者未同意，等待站务审核' : '等待作者回应或站务审核';
  }
  if (claim.status === 'approved') return claim.result === 'maintainer' ? '已通过，你已成为维护者' : '已通过，你已成为作者';
  if (claim.status === 'rejected') return '已驳回';
  if (claim.status === 'withdrawn') return '已撤回';
  return requestStatusLabel(claim.status);
}

/** 前端预校验认领说明，返回错误文案或空串（服务端会再校验一次） */
export function validateClaimEvidence(text) {
  const t = String(text || '').trim();
  if (t.length < CLAIM_EVIDENCE_MIN) return `请填写至少 ${CLAIM_EVIDENCE_MIN} 个字的说明和证据链接`;
  if (t.length > CLAIM_EVIDENCE_MAX) return `说明最多 ${CLAIM_EVIDENCE_MAX} 字`;
  return '';
}

export const REQUEST_KIND_LABELS = {
  invite: '共同维护邀请',
  transfer: '作品交接',
  claim: '认领申请',
};

export const REQUEST_STATUS_LABELS = {
  pending: '待回应',
  approved: '已接受',
  rejected: '已拒绝',
  withdrawn: '已撤回',
  expired: '已过期',
};

export const requestKindLabel = (kind) => REQUEST_KIND_LABELS[kind] || kind || '';
export const requestStatusLabel = (status) => REQUEST_STATUS_LABELS[status] || status || '';

/**
 * 当前用户对作品的角色：owner / maintainer / admin / null。
 * 管理员同时是作者时返回 owner；页面据此决定显示哪些入口。
 */
export function workRoleOf(work, userId, { maintainerIds = [], isAdmin = false } = {}) {
  if (!work || !userId) return null;
  if (work.user_id === userId) return 'owner';
  if (maintainerIds.includes(userId)) return 'maintainer';
  if (isAdmin) return 'admin';
  return null;
}

/** 能否编辑作品内容（作者、维护者、管理员） */
export const canEditWork = (role) => role === 'owner' || role === 'maintainer' || role === 'admin';
/** 能否改可见性、分组、删除作品、管理维护者和交接（作者、管理员） */
export const canManageWork = (role) => role === 'owner' || role === 'admin';

/**
 * 把一条请求归到个人中心的分区：incoming（等我回应）/ outgoing（我发出的）/ history。
 */
export function classifyRequest(req, userId, now = Date.now()) {
  const pending = req.status === 'pending' && !(req.expires_at && new Date(req.expires_at).getTime() <= now);
  if (!pending) return 'history';
  if (req.target_user_id === userId) return 'incoming';
  return 'outgoing';
}

// ---------------------------------------------------------------------------
// 内存实现（mockSupabase 用）。db 需含 works、profiles、work_maintainers、
// work_ownership_requests、work_ownership_events 数组。出错时抛 Error(中文提示)。
// ---------------------------------------------------------------------------

const nowIso = (now) => new Date(now).toISOString();
let seq = 0;
const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

function ensureTables(db) {
  db.work_maintainers ||= [];
  db.work_ownership_requests ||= [];
  db.work_ownership_events ||= [];
}

function requireMember(ctx) {
  if (!ctx.uid || ctx.isAnonymous) throw new Error('请先登录正式账号');
  return ctx.uid;
}

function findWork(db, workId) {
  const work = db.works.find((w) => w.id === workId);
  if (!work) throw new Error('作品不存在');
  return work;
}

function profileExists(db, userId) {
  return !!userId && db.profiles.some((p) => p.id === userId);
}

function isMaintainer(db, workId, userId) {
  return db.work_maintainers.some((m) => m.work_id === workId && m.user_id === userId);
}

function logEvent(db, ev, now) {
  db.work_ownership_events.push({ id: db.work_ownership_events.length + 1, created_at: nowIso(now), ...ev });
}

export function expireStale(db, workId = null, now = Date.now()) {
  ensureTables(db);
  for (const r of db.work_ownership_requests) {
    if (r.status === 'pending' && new Date(r.expires_at).getTime() <= now && (!workId || r.work_id === workId)) {
      r.status = 'expired';
      r.decided_at = nowIso(now);
    }
  }
}

export function canMaintainWorkMem(db, ctx, workId) {
  ensureTables(db);
  if (!ctx.uid || ctx.isAnonymous) return false;
  if (ctx.isAdmin) return true;
  const work = db.works.find((w) => w.id === workId);
  if (!work) return false;
  return work.user_id === ctx.uid || isMaintainer(db, workId, ctx.uid);
}

function insertRequest(db, workId, kind, requesterId, targetId, now) {
  const req = {
    id: newId('req'),
    work_id: workId,
    kind,
    requester_id: requesterId,
    target_user_id: targetId,
    status: 'pending',
    evidence: null,
    result: null,
    decided_by: null,
    decision_note: null,
    created_at: nowIso(now),
    expires_at: nowIso(now + REQUEST_TTL_DAYS * 86400000),
    decided_at: null,
  };
  db.work_ownership_requests.push(req);
  return req.id;
}

export function inviteMaintainer(db, ctx, workId, userId, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const work = findWork(db, workId);
  if (uid !== work.user_id && !ctx.isAdmin) throw new Error('只有作者可以邀请维护者');
  if (!profileExists(db, userId)) throw new Error('用户不存在');
  if (userId === work.user_id) throw new Error('作者本人无需邀请');
  if (isMaintainer(db, workId, userId)) throw new Error('对方已是维护者');
  expireStale(db, workId, now);
  const pending = db.work_ownership_requests.filter((r) => r.work_id === workId && r.kind === 'invite' && r.status === 'pending');
  if (pending.some((r) => r.target_user_id === userId)) throw new Error('已邀请过对方，请等待回应');
  const count = db.work_maintainers.filter((m) => m.work_id === workId).length + pending.length;
  if (count >= MAX_MAINTAINERS) throw new Error(`维护者（含待接受邀请）最多 ${MAX_MAINTAINERS} 人`);
  return insertRequest(db, workId, 'invite', uid, userId, now);
}

export function requestTransfer(db, ctx, workId, userId, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const work = findWork(db, workId);
  if (uid !== work.user_id && !ctx.isAdmin) throw new Error('只有作者可以发起交接');
  if (!profileExists(db, userId)) throw new Error('用户不存在');
  if (userId === work.user_id) throw new Error('不能交接给作者本人');
  expireStale(db, workId, now);
  if (db.work_ownership_requests.some((r) => r.work_id === workId && r.kind === 'transfer' && r.status === 'pending')) {
    throw new Error('已有待接受的交接，请先撤回');
  }
  return insertRequest(db, workId, 'transfer', uid, userId, now);
}

export function respondRequest(db, ctx, requestId, accept, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const r = db.work_ownership_requests.find((x) => x.id === requestId);
  if (!r || r.target_user_id !== uid || !['invite', 'transfer'].includes(r.kind)) throw new Error('请求不存在');
  if (r.status !== 'pending') throw new Error('该请求已处理');
  if (new Date(r.expires_at).getTime() <= now) {
    r.status = 'expired';
    r.decided_at = nowIso(now);
    return 'expired';
  }
  if (!accept) {
    Object.assign(r, { status: 'rejected', decided_by: uid, decided_at: nowIso(now) });
    return 'rejected';
  }
  const work = findWork(db, r.work_id);
  const owner = work.user_id;
  if (r.kind === 'invite') {
    if (owner === uid) throw new Error('你已是该作品作者');
    if (db.work_maintainers.filter((m) => m.work_id === r.work_id).length >= MAX_MAINTAINERS) {
      throw new Error(`维护者已满 ${MAX_MAINTAINERS} 人`);
    }
    if (!isMaintainer(db, r.work_id, uid)) {
      db.work_maintainers.push({ work_id: r.work_id, user_id: uid, added_by: r.requester_id, created_at: nowIso(now) });
    }
    logEvent(db, { work_id: r.work_id, action: 'maintainer_added', actor_id: uid, to_user_id: uid, request_id: r.id }, now);
  } else {
    const requesterIsAdmin = db.profiles.some((p) => p.id === r.requester_id && p.is_admin);
    if (r.requester_id !== owner && !requesterIsAdmin) {
      Object.assign(r, { status: 'expired', decided_at: nowIso(now) });
      throw new Error('作品作者已变更，该交接已失效');
    }
    applyTransfer(db, r.work_id, uid, uid, r.id, true, now);
  }
  Object.assign(r, {
    status: 'approved',
    decided_by: uid,
    decided_at: nowIso(now),
    result: r.kind === 'transfer' ? 'owner' : 'maintainer',
  });
  return 'approved';
}

// 转移作者：交接、认领共用（对应 SQL work_ownership_apply_transfer）
function applyTransfer(db, workId, newOwner, actor, requestId, keepOld, now) {
  const work = findWork(db, workId);
  const old = work.user_id;
  if (old === newOwner) return;
  work.user_id = newOwner;
  work.group_id = null;
  db.work_maintainers = db.work_maintainers.filter((m) => !(m.work_id === workId && m.user_id === newOwner));
  logEvent(db, { work_id: workId, action: 'owner_transferred', actor_id: actor, from_user_id: old, to_user_id: newOwner, request_id: requestId }, now);
  if (keepOld !== false) {
    if (!isMaintainer(db, workId, old)) {
      db.work_maintainers.push({ work_id: workId, user_id: old, added_by: actor, created_at: nowIso(now) });
    }
    logEvent(db, { work_id: workId, action: 'maintainer_added', actor_id: actor, to_user_id: old, request_id: requestId }, now);
  }
  for (const other of db.work_ownership_requests) {
    if (other.work_id === workId && other.status === 'pending'
      && ((other.kind === 'invite' && other.target_user_id === newOwner) || other.kind === 'transfer')) {
      Object.assign(other, { status: 'withdrawn', decided_at: nowIso(now) });
    }
  }
}

export function withdrawRequest(db, ctx, requestId, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const r = db.work_ownership_requests.find((x) => x.id === requestId);
  if (!r) throw new Error('请求不存在');
  const work = db.works.find((w) => w.id === r.work_id);
  // 认领只能由申请人或站务撤回
  const ownerMay = r.kind !== 'claim' && work?.user_id === uid;
  if (r.requester_id !== uid && !ownerMay && !ctx.isAdmin) throw new Error('请求不存在');
  if (r.status !== 'pending') throw new Error('该请求已处理');
  Object.assign(r, { status: 'withdrawn', decided_by: uid, decided_at: nowIso(now) });
}

export function removeMaintainer(db, ctx, workId, userId, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const work = findWork(db, workId);
  const self = userId === uid;
  if (!self && uid !== work.user_id && !ctx.isAdmin) throw new Error('只有作者可以移除维护者');
  if (!isMaintainer(db, workId, userId)) throw new Error('对方不是该作品的维护者');
  db.work_maintainers = db.work_maintainers.filter((m) => !(m.work_id === workId && m.user_id === userId));
  logEvent(db, { work_id: workId, action: self ? 'maintainer_left' : 'maintainer_removed', actor_id: uid, from_user_id: userId }, now);
}

const usernameOf = (db, id) => db.profiles.find((p) => p.id === id)?.username || null;

export function getMaintainers(db, workId) {
  ensureTables(db);
  return db.work_maintainers
    .filter((m) => m.work_id === workId)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map((m) => {
      const p = db.profiles.find((x) => x.id === m.user_id) || {};
      return { user_id: m.user_id, username: p.username || null, avatar_url: p.avatar_url || null, created_at: m.created_at };
    });
}

export function listRequests(db, ctx, workId = null, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  expireStale(db, workId, now);
  return db.work_ownership_requests
    .filter((r) => ['invite', 'transfer'].includes(r.kind))
    .filter((r) => !workId || r.work_id === workId)
    .map((r) => ({ r, work: db.works.find((w) => w.id === r.work_id) }))
    .filter(({ r, work }) => work && (
      r.requester_id === uid || r.target_user_id === uid || work.user_id === uid || (workId && ctx.isAdmin)
    ))
    .sort((a, b) => (Number(b.r.status === 'pending') - Number(a.r.status === 'pending'))
      || String(b.r.created_at).localeCompare(String(a.r.created_at)))
    .slice(0, 100)
    .map(({ r, work }) => ({
      id: r.id,
      work_id: r.work_id,
      work_title: work.title,
      kind: r.kind,
      status: r.status,
      requester_id: r.requester_id,
      requester_name: usernameOf(db, r.requester_id),
      target_user_id: r.target_user_id,
      target_name: usernameOf(db, r.target_user_id),
      created_at: r.created_at,
      expires_at: r.expires_at,
      decided_at: r.decided_at,
    }));
}

export function listMaintainedWorks(db, ctx) {
  ensureTables(db);
  if (!ctx.uid) return [];
  return db.work_maintainers
    .filter((m) => m.user_id === ctx.uid)
    .map((m) => ({ m, work: db.works.find((w) => w.id === m.work_id) }))
    .filter(({ work }) => work)
    .sort((a, b) => String(b.m.created_at).localeCompare(String(a.m.created_at)))
    .map(({ m, work }) => ({
      id: work.id,
      title: work.title,
      owner_id: work.user_id,
      owner_name: usernameOf(db, work.user_id),
      visibility: work.visibility,
      since: m.created_at,
    }));
}

export function searchProfiles(db, ctx, query) {
  requireMember(ctx);
  const q = String(query || '').trim();
  if (!q) return [];
  const lower = q.toLowerCase();
  return db.profiles
    .filter((p) => String(p.username || '').toLowerCase().includes(lower))
    .sort((a, b) => (Number(b.username === q) - Number(a.username === q))
      || a.username.length - b.username.length
      || a.username.localeCompare(b.username))
    .slice(0, 8)
    .map((p) => ({ id: p.id, username: p.username, avatar_url: p.avatar_url || null }));
}

// ---------------------------------------------------------------------------
// 认领（PR 2，对应 20261205000200_work_claims.sql）
// ---------------------------------------------------------------------------

export function requestClaim(db, ctx, workId, evidence, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const work = db.works.find((w) => w.id === workId);
  if (!work) throw new Error('作品不存在');
  if (work.visibility !== 'public' && !isMaintainer(db, workId, uid)) throw new Error('作品不存在');
  if (work.user_id === uid) throw new Error('你已是该作品作者');
  const err = validateClaimEvidence(evidence);
  if (err) throw new Error(err);
  const mine = db.work_ownership_requests.filter((r) => r.work_id === workId && r.kind === 'claim' && r.target_user_id === uid);
  if (mine.some((r) => r.status === 'pending')) throw new Error('你已提交过认领申请，请等待处理');
  if (mine.some((r) => r.status === 'rejected' && new Date(r.decided_at).getTime() > now - CLAIM_COOLDOWN_DAYS * 86400000)) {
    throw new Error(`该作品的认领申请被驳回后 ${CLAIM_COOLDOWN_DAYS} 天内不能再次提交`);
  }
  const id = insertRequest(db, workId, 'claim', uid, uid, now);
  const req = db.work_ownership_requests.find((r) => r.id === id);
  Object.assign(req, { evidence: String(evidence).trim(), expires_at: '9999-12-31T00:00:00.000Z', owner_response: null, owner_responded_at: null });
  return id;
}

function findPendingClaim(db, requestId) {
  const r = db.work_ownership_requests.find((x) => x.id === requestId && x.kind === 'claim');
  if (!r) throw new Error('请求不存在');
  return r;
}

export function respondClaim(db, ctx, requestId, agree, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const r = findPendingClaim(db, requestId);
  const work = db.works.find((w) => w.id === r.work_id);
  if (!work || work.user_id !== uid) throw new Error('请求不存在');
  if (r.status !== 'pending') throw new Error('该请求已处理');
  if (agree) {
    applyTransfer(db, r.work_id, r.requester_id, uid, r.id, true, now);
    Object.assign(r, {
      status: 'approved', result: 'owner', owner_response: 'agreed', owner_responded_at: nowIso(now),
      decided_by: uid, decided_at: nowIso(now),
    });
    return 'approved';
  }
  Object.assign(r, { owner_response: 'declined', owner_responded_at: nowIso(now) });
  return 'escalated';
}

export function decideClaim(db, ctx, requestId, decision, note, keepOriginal = true, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  if (!ctx.isAdmin) throw new Error('只有站务可以审核认领');
  if (!['owner', 'maintainer', 'reject'].includes(decision)) throw new Error('未知的处理结果');
  const n = String(note || '').trim();
  if (n.length < 2) throw new Error('请填写处理理由');
  if (n.length > CLAIM_NOTE_MAX) throw new Error(`处理理由最多 ${CLAIM_NOTE_MAX} 字`);
  const r = findPendingClaim(db, requestId);
  if (r.status !== 'pending') throw new Error('该请求已处理');
  const work = findWork(db, r.work_id);
  if (decision === 'owner') {
    applyTransfer(db, r.work_id, r.requester_id, uid, r.id, keepOriginal !== false, now);
  } else if (decision === 'maintainer') {
    if (work.user_id === r.requester_id) throw new Error('申请人已是作者');
    if (!isMaintainer(db, r.work_id, r.requester_id)) {
      if (db.work_maintainers.filter((m) => m.work_id === r.work_id).length >= MAX_MAINTAINERS) {
        throw new Error(`维护者已满 ${MAX_MAINTAINERS} 人`);
      }
      db.work_maintainers.push({ work_id: r.work_id, user_id: r.requester_id, added_by: uid, created_at: nowIso(now) });
      logEvent(db, { work_id: r.work_id, action: 'maintainer_added', actor_id: uid, to_user_id: r.requester_id, request_id: r.id }, now);
    }
  }
  Object.assign(r, {
    status: decision === 'reject' ? 'rejected' : 'approved',
    result: decision === 'reject' ? null : decision,
    decided_by: uid,
    decision_note: n,
    decided_at: nowIso(now),
  });
  return decision === 'reject' ? 'rejected' : 'approved';
}

export function listClaims(db, ctx, { admin = false, workId = null } = {}, now = Date.now()) {
  ensureTables(db);
  const uid = requireMember(ctx);
  const asAdmin = admin && ctx.isAdmin;
  return db.work_ownership_requests
    .filter((r) => r.kind === 'claim' && (!workId || r.work_id === workId))
    .map((r) => ({ r, work: db.works.find((w) => w.id === r.work_id) }))
    .filter(({ r, work }) => work && (asAdmin
      ? r.status === 'pending'
      : (r.requester_id === uid || work.user_id === uid)))
    .sort((a, b) => (Number(b.r.status === 'pending') - Number(a.r.status === 'pending'))
      || String(b.r.created_at).localeCompare(String(a.r.created_at)))
    .slice(0, 100)
    .map(({ r, work }) => {
      const ownerName = usernameOf(db, work.user_id);
      return {
        id: r.id,
        work_id: r.work_id,
        work_title: work.title,
        owner_id: work.user_id,
        owner_name: ownerName,
        requester_id: r.requester_id,
        requester_name: usernameOf(db, r.requester_id),
        status: r.status,
        evidence: r.evidence,
        owner_response: r.owner_response || null,
        owner_responded_at: r.owner_responded_at || null,
        result: r.result,
        decision_note: r.decision_note,
        created_at: r.created_at,
        decided_at: r.decided_at,
        ready_for_review: r.status === 'pending' && (
          r.owner_response === 'declined'
          || new Date(r.created_at).getTime() <= now - CLAIM_OWNER_WAIT_DAYS * 86400000
          || ownerName === null
        ),
      };
    });
}
