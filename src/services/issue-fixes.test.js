import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldUsePersonalMemory,
  readMemoryEnabled,
  writeMemoryEnabled,
  buildYiliChatPayload,
  YILI_MEMORY_KEY,
} from './yili-chat-logic.js';
import { resolveSearchEnterTarget } from './search.js';
import {
  getWorkDraftKey,
  hasWorkDraftContent,
  loadWorkDraft,
  saveWorkDraft,
  clearWorkDraft,
} from './work-draft.js';
import { runAgent } from '../../workers/functions/yili-chat.mjs';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('Issue #254：shouldUsePersonalMemory 严格尊重关闭标记并兼容默认开启', () => {
  const ctx = { userId: 'u1', idToken: 'tok-1' };
  assert.equal(shouldUsePersonalMemory({ ...ctx }), true);
  assert.equal(shouldUsePersonalMemory({ ...ctx, memoryEnabled: true }), true);
  assert.equal(shouldUsePersonalMemory({ ...ctx, memoryEnabled: false }), false);
  assert.equal(shouldUsePersonalMemory({ ...ctx, memoryEnabled: 'off' }), false);
  assert.equal(shouldUsePersonalMemory({ ...ctx, memoryEnabled: 'false' }), false);
  assert.equal(shouldUsePersonalMemory({ ...ctx, memoryEnabled: 0 }), false);
  assert.equal(shouldUsePersonalMemory({ userId: null, idToken: 'tok', memoryEnabled: true }), false);
});

test('Issue #254：localStorage 异常时读写记忆开关安全降级不抛错', () => {
  const brokenStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  assert.equal(readMemoryEnabled(brokenStorage), true);
  const res = writeMemoryEnabled(brokenStorage, false);
  assert.equal(res.ok, false);
  assert.ok(res.error.includes('本地存储'));

  const okStorage = makeMemoryStorage();
  assert.equal(writeMemoryEnabled(okStorage, false).ok, true);
  assert.equal(okStorage.getItem(YILI_MEMORY_KEY), 'off');
  assert.equal(readMemoryEnabled(okStorage), false);
  assert.equal(writeMemoryEnabled(okStorage, true).ok, true);
  assert.equal(readMemoryEnabled(okStorage), true);

  const body = buildYiliChatPayload([{ role: 'user', content: 'hi' }], { userId: 'u1', idToken: 't1' }, false);
  assert.equal(body.memoryEnabled, false);
});

test('Issue #254：runAgent 在 memoryEnabled=false 时不读不写个人记忆且正常回复', async () => {
  let readCount = 0;
  let writeCount = 0;
  let capturedSystem = '';

  const result = await runAgent(
    [{ role: 'user', content: '我喜欢像素风独立游戏，推荐几个吧' }],
    {
      userId: 'u-100',
      idToken: 'token-100',
      memoryEnabled: false,
      deps: {
        anonClient: null,
        makeUserClient: () => ({ fake: true }),
        loadUserMemory: async () => {
          readCount += 1;
          return { memory_text: '喜欢：旧记忆内容' };
        },
        saveUserMemory: async () => {
          writeCount += 1;
        },
        loadMemory: async () => '',
        callLLM: async (history) => {
          capturedSystem = history[0]?.content || '';
          return { content: '好呀，去发现页看看独立游戏～' };
        },
      },
    }
  );

  assert.equal(readCount, 0);
  assert.equal(writeCount, 0);
  assert.equal(capturedSystem.includes('【用户记忆】'), false);
  assert.equal(result.reply, '好呀，去发现页看看独立游戏～');
});

test('Issue #254：runAgent 在 memoryEnabled=true 时正常读取并写入偏好记忆', async () => {
  let readCount = 0;
  let savedText = '';
  let capturedSystem = '';

  const result = await runAgent(
    [{ role: 'user', content: '我喜欢科幻小说' }],
    {
      userId: 'u-100',
      idToken: 'token-100',
      memoryEnabled: true,
      deps: {
        anonClient: null,
        makeUserClient: () => ({ fake: true }),
        loadUserMemory: async () => {
          readCount += 1;
          return { memory_text: '喜欢：极简工具' };
        },
        saveUserMemory: async (_client, _uid, text) => {
          savedText = text;
        },
        loadMemory: async () => '',
        callLLM: async (history) => {
          capturedSystem = history[0]?.content || '';
          return { content: '收到，科幻小说记下啦～' };
        },
      },
    }
  );

  assert.equal(readCount, 1);
  assert.equal(capturedSystem.includes('【用户记忆】'), true);
  assert.equal(capturedSystem.includes('极简工具'), true);
  assert.ok(savedText.includes('科幻小说'));
  assert.equal(result.reply, '收到，科幻小说记下啦～');
});

test('Issue #232：SearchBar 改词后立即按 Enter 绝不误跳上一词结果', () => {
  const prevResults = [{ id: 'work-old', title: '旧关键词作品' }];

  // 刚改词、尚未完成新词搜索（resultsQuery 仍是旧词）
  const stale = resolveSearchEnterTarget({
    query: '不存在的新词',
    resultsQuery: '旧词',
    loading: false,
    results: prevResults,
    activeIndex: 0,
  });
  assert.deepEqual(stale, { action: 'search', target: null });

  // 正在 loading 中按 Enter
  const busy = resolveSearchEnterTarget({
    query: '旧词',
    resultsQuery: '旧词',
    loading: true,
    results: prevResults,
    activeIndex: 0,
  });
  assert.deepEqual(busy, { action: 'search', target: null });

  // 结果与当前关键词完全一致且加载完成 → 允许跳转
  const fresh = resolveSearchEnterTarget({
    query: '旧词',
    resultsQuery: '旧词',
    loading: false,
    results: prevResults,
    activeIndex: 0,
  });
  assert.equal(fresh.action, 'navigate');
  assert.equal(fresh.target?.id, 'work-old');
});

test('Issue #237：新建作品草稿可按 sourceIdeaId 隔离保存、恢复与清空', () => {
  const storage = makeMemoryStorage();
  const key = getWorkDraftKey('idea-42');

  // 默认空白状态不落盘
  assert.equal(hasWorkDraftContent({ title: '', url: '', workTypes: ['website'], visibility: 'public', aiDegree: 'unknown', derivativeAllowed: true }), false);
  saveWorkDraft(storage, key, { title: '', url: '', workTypes: ['website'], visibility: 'public', aiDegree: 'unknown', derivativeAllowed: true });
  assert.equal(loadWorkDraft(storage, key), null);

  // 填写草稿后可恢复
  saveWorkDraft(storage, key, { title: '草稿作品', url: 'https://draft.example.com', workTypes: ['website'] });
  const restored = loadWorkDraft(storage, key);
  assert.equal(restored?.title, '草稿作品');
  assert.equal(restored?.url, 'https://draft.example.com');
  assert.equal(loadWorkDraft(storage, getWorkDraftKey(null)), null);

  clearWorkDraft(storage, key);
  assert.equal(loadWorkDraft(storage, key), null);
});
