# D9 · 试点准入与原站接入源码导读

邀请试点使用原依门账号与一次性邀请码。新增加入说明、复制邀请函、成员停用、四条本机示例和空结果搜索全社区。

## Architecture Map

React 页面与社区 API 是同一套源码。`dist/server` 供模拟账号和 SQLite 预览。`dist/supabase` 在 Worker 内调用原站 Supabase Auth，在专用 PostgreSQL schema 保存社区内容，并访问私有文件桶。两个部署入口使用同一后端。

## Execution Flow

1. `NavigationLogin → /api/community/login → signInWithNavigation`。原站 Auth 校验登录，Worker 用 HTTPS 的 HttpOnly Cookie 保存短期会话。由原账号的 Supabase User ID 得出稳定的社区加入编号。
2. `issueCode → confirmCode → membership`。审核员按账号编号发码，兑换成功开通资格。停用同步清除资格与邀请码并写入审计。每次写入、发言读取和附件下载都检查资格。
   宗主走同一个 `/api/community/invite`。审核员预开通时由服务端从唯一的宗主账号 ID 得到目标并记录 `mentor_granted`。实际读取和写入都重新核对当前登录身份。停用后记录归零，角色配置变更时旧宗主的预开通也停止生效。
3. `api → createPostgresDatabase → yimen_community`。绑定变量、使用私有 schema，事务包住写入和审计。附件经 `createSupabaseObjectStore` 读写，对外下载经过帖子和上级回复的可见性判断。
4. `CommunityFeed → searchAll` 用已有搜索词和排序切到全社区。预览模式才生成样例，展示时标明来源。
5. `homeHighlights → HomeHighlights / CommunityFeed` 从已获准读取的帖子选宗主通讯和热门选题，首页轮播与列表使用同一组选中条目去重。`CommunityFeed` 按官方内容类型分组，写入权限仍由 `api.js` 校验。
6. `CommunityFeed → Materials → PostLink` 从原帖子快照筛选资源分享，再按帖子所属圈子过滤。搜索和圈子留在页面地址中，返回资料列表可恢复。文件仍经原帖的授权下载入口。

## Key Files

- [原站账号会话](../../server/navigation-auth.js) · [入会与停用](../../server/membership.js) · [加入交互](../../ui/PilotDialogs.jsx)
- [Worker 接入](../../server/supabase-worker.js) · [数据库适配](../../server/postgres-db.js) · [私有文件](../../server/supabase-store.js) · [Supabase 基础迁移](../../../supabase/migrations/20261129000100_community_pilot.sql) · [宗主准入增量迁移](../../../supabase/migrations/20261130000100_community_pilot_mentor_access.sql)
- [本机示例](../../server/seed.json) · [PostgreSQL 验收](../../test/supabase.test.mjs)
- [轮播选帖与排序](../../ui/feedSort.js) · [官方发布、圈子与资料入口](../../ui/CommunityHome.jsx)

## Why

同一个 Supabase 账号可以从导航和社区登录，社区只维护自己的成员资格和内容。SQL 继续由已有社区 API 控制，用专用权限连接原项目。私有对象存储与帖子可见性分别由 Storage 和社区 API 校验。

## Alternatives

用独立 Auth 和数据库会增加账号同步与运营成本。浏览器直连社区表和附件需要另写一套权限与上传规则。当前复用原站项目，权限和内容规则继续在 Worker 中执行。

## Recommended Reading Order

用 5 分钟看登录页与邀请函，10 分钟读 `membership.js` 与 `navigation-auth.js`，再用 10 分钟看 Worker、迁移和数据库适配。最后用 5 分钟看停用和恢复测试。真实试点的配置见[运行说明](../../README.md#构建与托管)。
