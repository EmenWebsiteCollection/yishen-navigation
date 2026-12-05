import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIVATE_DEPLOY_BLOCK_MESSAGE,
  assertCanDeployWork,
  shouldRevokeDeployOnVisibilityChange,
  getVisibleDeployUrl,
  getPublicCreatorWorksQueryOptions,
  mapWorkSaveError,
} from './work-visibility-logic.js';

test('#237-01 私密作品禁止上传公开静态部署包，公开作品允许', () => {
  assert.equal(assertCanDeployWork({ id: 'w-1', visibility: 'public' }), true);
  assert.throws(
    () => assertCanDeployWork({ id: 'w-2', visibility: 'private' }),
    (err) => err.message === PRIVATE_DEPLOY_BLOCK_MESSAGE
  );
  assert.throws(() => assertCanDeployWork(null), /作品不存在/);
});

test('#237-01 作品切为私密且存在 deploy_url 时触发公开部署清理', () => {
  assert.equal(
    shouldRevokeDeployOnVisibilityChange(
      { id: 'w-1', visibility: 'public', deploy_url: 'https://example.supabase.co/storage/v1/object/public/work_deploys/w-1' },
      'private'
    ),
    true
  );
  assert.equal(
    shouldRevokeDeployOnVisibilityChange({ id: 'w-1', visibility: 'public', deploy_url: null }, 'private'),
    false
  );
  assert.equal(
    shouldRevokeDeployOnVisibilityChange(
      { id: 'w-1', visibility: 'private', deploy_url: 'https://example.supabase.co/x' },
      'public'
    ),
    false
  );
});

test('#237-01 详情页不向私密作品暴露公开静态预览链接', () => {
  assert.equal(
    getVisibleDeployUrl({ visibility: 'public', deploy_url: 'https://example.com/preview' }),
    'https://example.com/preview'
  );
  assert.equal(
    getVisibleDeployUrl({ visibility: 'private', deploy_url: 'https://example.com/preview' }),
    ''
  );
  assert.equal(getVisibleDeployUrl(null), '');
});

test('#270 公开创作者主页查询参数固定仅展示公开作品', () => {
  const opts = getPublicCreatorWorksQueryOptions('user-1', 50);
  assert.deepEqual(opts, {
    currentUserId: 'user-1',
    visibility: 'public',
    pageSize: 50,
  });
});

test('#237-02 数据库 url 非空与唯一约束错误转换为友好中文提示', () => {
  const dup = mapWorkSaveError({ code: '23505', message: 'duplicate key value' });
  assert.match(dup.message, /该网址已存在/);

  const notNull = mapWorkSaveError({
    code: '23502',
    message: 'null value in column "url" of relation "works" violates not-null constraint',
  });
  assert.match(notNull.message, /002_discovery\.sql/);

  const other = new Error('network error');
  assert.equal(mapWorkSaveError(other), other);
});
