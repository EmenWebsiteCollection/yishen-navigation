// src/services/work-visibility-logic.js
// 作品可见性、静态部署边界与公开主页查询策略的纯逻辑模块（#237-01, #237-02, #270）

export const PRIVATE_DEPLOY_BLOCK_MESSAGE =
  '私密作品暂不支持公开静态预览部署；请先将作品设为「公开」后再上传部署包。';

/**
 * 校验作品当前可见性是否允许上传公开静态部署包（#237-01）
 */
export function assertCanDeployWork(work) {
  if (!work) throw new Error('作品不存在');
  if (work.visibility === 'private') {
    throw new Error(PRIVATE_DEPLOY_BLOCK_MESSAGE);
  }
  return true;
}

/**
 * 判断此次可见性变更是否需要自动清理已存在的公开静态预览部署（#237-01）
 */
export function shouldRevokeDeployOnVisibilityChange(currentWork, nextVisibility) {
  const normalizedNext = nextVisibility === 'private' ? 'private' : 'public';
  return normalizedNext === 'private' && Boolean(currentWork?.deploy_url);
}

/**
 * 判断详情页是否应展示公开静态托管预览地址（#237-01）
 */
export function getVisibleDeployUrl(work) {
  if (!work || work.visibility === 'private') return '';
  return work.deploy_url || '';
}

/**
 * 公开创作者主页（/user/:id）固定只查公开作品，确保本人预览与访客视角一致（#270）
 */
export function getPublicCreatorWorksQueryOptions(currentUserId, pageSize = 100) {
  return {
    currentUserId: currentUserId || null,
    visibility: 'public',
    pageSize,
  };
}

/**
 * 将数据库约束错误转成面向用户的中文提示（#237-02）
 */
export function mapWorkSaveError(error) {
  if (!error) return null;
  if (error.code === '23505') {
    return new Error('该网址已存在，无法重复创建。');
  }
  if (error.code === '23502' && /\burl\b/i.test(String(error.message || error.details || ''))) {
    return new Error('数据库尚未放开非链接类作品的空网址约束，请联系管理员执行 sql/002_discovery.sql 迁移。');
  }
  return error;
}
