// 作品共同维护与交接（#237 第 05 项）数据访问层。
// 写操作全部走 SECURITY DEFINER RPC（见 supabase/migrations/20261205000100_work_maintainers.sql），
// 前端不直接写 work_maintainers / work_ownership_requests / work_ownership_events。
import { supabase } from './supabase.js';
import { isAdmin } from './works.js';
import { workRoleOf } from './work-maintainers-logic.js';

export {
  MAX_MAINTAINERS,
  requestKindLabel,
  requestStatusLabel,
  workRoleOf,
  canEditWork,
  canManageWork,
  classifyRequest,
} from './work-maintainers-logic.js';

// 迁移未执行时 RPC 不存在：统一给出可读提示，读取类接口降级为空
const isMissingRpc = (error) =>
  !!error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message || ''));

const unwrap = (error) => {
  if (isMissingRpc(error)) return new Error('共同维护功能尚未就绪（数据库迁移未执行）');
  return new Error(error?.message || '操作失败，请稍后再试');
};

async function call(name, params) {
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw unwrap(error);
  return data;
}

async function read(name, params) {
  const { data, error } = await supabase.rpc(name, params);
  if (error) {
    if (isMissingRpc(error)) return [];
    throw unwrap(error);
  }
  return Array.isArray(data) ? data : [];
}

/** 作品的共同维护者（不含作者） */
export const getWorkMaintainers = (workId) => read('get_work_maintainers', { p_work_id: workId });

/** 当前登录用户能否维护该作品（作者 / 维护者 / 管理员）。服务端判定为准。 */
export const canMaintainWork = async (workId) => {
  if (!workId) return false;
  const { data, error } = await supabase.rpc('can_maintain_work', { p_work_id: workId });
  if (error) return false;
  return !!data;
};

/**
 * 页面用：当前用户在作品上的角色，以及维护者列表。
 * 迁移未执行时 maintainers 为空，角色退化为原来的「作者 / 管理员」判断。
 */
export const getMyWorkRole = async (work, userId) => {
  if (!work || !userId) return { role: null, maintainers: [] };
  const [maintainers, admin] = await Promise.all([
    getWorkMaintainers(work.id).catch(() => []),
    isAdmin(userId).catch(() => false),
  ]);
  const role = workRoleOf(work, userId, { maintainerIds: maintainers.map((m) => m.user_id), isAdmin: admin });
  return { role, maintainers };
};

export const inviteWorkMaintainer = (workId, userId) =>
  call('invite_work_maintainer', { p_work_id: workId, p_user_id: userId });

export const requestWorkTransfer = (workId, userId) =>
  call('request_work_transfer', { p_work_id: workId, p_user_id: userId });

/** 接受或拒绝邀请 / 交接。返回 approved / rejected / expired */
export const respondWorkRequest = (requestId, accept) =>
  call('respond_work_request', { p_request_id: requestId, p_accept: !!accept });

export const withdrawWorkRequest = (requestId) =>
  call('withdraw_work_request', { p_request_id: requestId });

/** 作者移除维护者；传自己的 id 即退出维护 */
export const removeWorkMaintainer = (workId, userId) =>
  call('remove_work_maintainer', { p_work_id: workId, p_user_id: userId });

/** 与我相关的请求；传 workId 时只看该作品 */
export const listWorkRequests = (workId = null) =>
  read('list_work_requests', { p_work_id: workId });

export const listMyMaintainedWorks = () => read('list_my_maintained_works', {});

export const searchProfilesForWork = (query) => {
  const q = String(query || '').trim();
  if (!q) return Promise.resolve([]);
  return read('search_profiles_for_work', { p_query: q });
};
