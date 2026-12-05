# 依门社区 · 试点版源码

基于 2026-11-29 公开试玩版的源码迭代。接手先读 [试点日志和完整交接](docs/依门社区试点功能说明.md)、[AGENTS.md](AGENTS.md) 和 [D9 源码导读](docs/03-learning/milestone-D9-source-guide.md)。[此前的公开试玩版](https://yimen-campus-community.vjx2b5tp5x.chatgpt.site)

## ⚠️ 合并前确认：旧 D1 / 平台注入头入口已全员降级为访客

本版不再读取 `oai-authenticated-user-id`、`oai-authenticated-user-email` 这类平台注入的请求头。旧的 D1 部署入口（`dist/server/index.js`）现在对所有人只返回访客视角：兑换邀请、发帖、回复、审核等受保护操作一律返回 401 或 403，身份不会再被请求头提升为成员或审核员。

**若还有在用该入口的环境，必须先在合并前完成迁移**，二选一：改配 `COMMUNITY_AUTH=supabase` 走依门会话认证，或按本文「构建与托管」一节的 Supabase Worker 流程整体迁移。未迁移的环境不要合并这一版，否则原有成员和审核员会全部失去权限。

预览身份只由 `dev/` 下的本机预览和公开试玩显式构造，对象必须带 `preview:true` 标记（见 [server/membership.js](server/membership.js) 的 `isMarkedPreview`）；正式入口 [server/worker.js](server/worker.js) 只导出不带预览身份的默认 `fetch`，本机预览入口单独放在 [dev/preview-worker.js](dev/preview-worker.js)。

## 本版改动

- 访客看到社区介绍和试点加入入口，登录后可复制加入编号给邀请人。试点成员可以读帖、发言和创建圈子。圈子在成员之间共享，入口位于右侧圈子卡。
- 右上角头像和昵称打开个人主页。本人可修改昵称、唯一社区 ID 和头像。点击帖子作者可进入其主页。
- 桌面往下读时，左侧栏目和右侧圈子保持可用。手机保留顶部栏目条。
- 侧栏「话题征集」沿用原讨论帖，栏目内提供「发起话题」。政策帖可标注适用学校、院系、届别和出处。
- 宗主在「话题征集」创建或结束轮次。成员通过「提交议题」进入当轮征集，可在原帖支持和补充。困惑榜按支持者人数排序，热议榜按公开讨论的参与人数排序。宗主可在原帖选题和发布答疑，答疑与原帖双向链接。
- 「经验与资源」下的「资料」集中显示官方入口和资源分享帖。成员资料按圈子筛选，点资料标题可回原帖。主帖、回复和追问各可上传 1 个 PDF、PNG 或 JPG（最多 5 MB），也可在正文贴链接。成员在发言下下载附件，搜索支持文件名。
- 搜索放在顶栏，列表内筛选当前栏目，空结果可带着关键词搜全社区。支持多个词、正文和附件名。「保研」「推免」可互搜，命中回复可直接跳到该条发言。
- 顶栏「我的动态」包含「回复我的」和「我的发言」。可点回对应回复，查看历史审核结果或修改后重提。
- 审核员按加入编号生成账号绑定的邀请函，可撤销未用邀请或停用现有成员。帖子和回复由服务端分词分流，未命中规则的直接发布，命中规则的暂存待复核。多类风险或近期多次风险待办会提级，明确命中拦截规则时提示修改。
- 启用账号编号后，审核员可在「邀请与成员」批量查询最多 10 个账号，勾选后发放或撤销未用邀请。逐项显示结果，重新查询可查看该账号最近的邀请操作。
- 试点内已发布内容可举报、撤回和下架。附件下载检查帖子、回复及上级回复的可见性。服务端还校验正式角色、写请求的来源、大小和频率。
- 审核通过后，邀请自动出现在申请人的「加入试点」页面。审核员在「身份核验 → 最近处理 → 站内邀请记录」查看发放、续领、接受和撤销记录。到期后可重发同一份邀请，当前仍有效的邀请保留原期限。

## 本机运行

社区列表服务端接口支持 `GET /api/community/posts?view=all&sort=active&limit=20`。显式传入 `view` 启用新查询，可带 `q`、`circle` 和上次返回的 `cursor`。搜索响应在 `matches` 中提供命中的回复编号。稀疏搜索可能返回空页与续页游标，只有游标为空时才已查完。原接口参数保持兼容。首页重点和回复提醒可分别读取 `/api/community/feed/highlights` 和 `/api/community/feed/replies`。

检出主仓库的 `feat/community-pilot-d9`，使用 **Node.js 24**，在仓库根目录运行以下命令。

```powershell
cd community-demo
npm ci
npm test
$env:YIMEN_PREVIEW_ACCOUNTS='1'
npm run preview
```

macOS 和 Linux 用 `YIMEN_PREVIEW_ACCOUNTS=1 npm run preview` 启动。

打开 **http://127.0.0.1:8789/**，点「登录加入」，选择「模拟同学 A（已受邀）」即可试玩。要验收邀请流程，用独立浏览器窗口分别登录「模拟同学 B（待邀请）」和「模拟审核员」。B 从「填写邀请码」取得加入编号，审核员据此生成邀请链接，B 打开链接并确认加入。

预览只监听本机，SQLite 数据、头像和附件都在内存里。重启后恢复四条示例帖子、两个升学示例圈子和模拟账号。端口占用时可设置 `YIMEN_PREVIEW_PORT`。

## 公开试玩构建

[直接打开 D9 公开试玩](https://yimen-community-d9-preview.vjx2b5tp5x.chatgpt.site)

从 `community-demo/` 运行 `npm run build -- --public-preview` 生成 `dist/client/`。静态托管这个目录即可。D9 页面在浏览器内使用模拟账号和短期内存数据。切换角色保留当前页的数据，刷新恢复示例。正式试点构建继续使用下文的 Supabase Worker。

## 源码入口

[社区入口与成员流程](docs/社区入口与成员流程.md)记录页面地址、账号状态文案和本机验收结果。

| 要改的内容 | 从这里读起 |
| --- | --- |
| 页面路由、数据请求与登录入口 | [ui/CommunityApp.jsx](ui/CommunityApp.jsx) |
| 个人主页与头像 | [ui/ProfilePage.jsx](ui/ProfilePage.jsx) · [server/profiles.js](server/profiles.js) |
| 列表、发帖窗与独立帖子页 | [ui/CommunityHome.jsx](ui/CommunityHome.jsx) · [ui/CommunityThread.jsx](ui/CommunityThread.jsx) |
| 排序规则与回答数 | [ui/feedSort.js](ui/feedSort.js) |
| 发帖、回复、核验与复核 | [server/api.js](server/api.js) · [server/membership.js](server/membership.js) · [server/review.js](server/review.js) |
| 发言附件选择、校验和下载 | [ui/AttachmentField.jsx](ui/AttachmentField.jsx) · [server/attachments.js](server/attachments.js) |
| 审核正反例与实际规则 | [test/community.test.mjs](test/community.test.mjs) · [server/moderate.js](server/moderate.js) · [server/rule-patterns.json](server/rule-patterns.json) |
| 查询、示例、表结构与迁移 | [server/storage.js](server/storage.js) · [server/seed.json](server/seed.json) · [db/schema.ts](db/schema.ts) · [drizzle/](drizzle/) |

审核台及话题、周报运营界面见[审核台与运营界面](docs/审核台与运营界面.md)。

## 构建与托管

`npm run build` 生成 `dist/server/index.js`（本机 SQLite 和旧 D1 的访客入口）与 `dist/supabase/index.js`（依门 Supabase Auth 试点 Worker）。首轮使用原依门账号和邀请资格。今后启用手机核验时，由原依门账号维护同一份核验状态。

本机预览入口不属于正式产物：`npm run preview` 用 `build.mjs --preview` 额外打包出 `dist/server/preview.js`，正式的 `dist/server/index.js` 与 `dist/supabase/index.js` 都不包含 `fetchLocalPreview`。

| 环境 | 身份与角色来源 |
| --- | --- |
| 浏览器预览 | 浏览器中的固定示例身份与临时数据库。 |
| 本机预览 | 只在本机端口选择的模拟身份。 |
| 独立测试、正式社区 | 对应项目验证的依门会话。宗主、开发组和审核员使用各环境服务端配置的账号授权。 |

发布负责人在独立测试项目核对构建提交、Auth 项目、域名和角色配置，并记录访客、普通成员和审核员的结果。身份缺失或验证不可用时，受保护操作拒绝或返回服务暂不可用，访客入口可继续读取。旧 D1 部署需要登录功能时，按本节的 Supabase Worker 流程迁移。托管核验记录见 [#266](https://github.com/EmenWebsiteCollection/yishen-navigation/issues/266)。

使用原仓库的 Cloudflare Workers 机制，在获授权的 HTTPS 测试站启用 Node 兼容。数据库组评审迁移，配置方在 Worker 设置账号、数据库、私有存储和角色权限。两份迁移、配置清单和验收顺序见[管理员和数据库组交接](docs/依门社区试点功能说明.md#管理员和数据库组交接)。[验证源码](test/supabase.test.mjs)

发布话题征集功能前，由数据库组评审并应用 [征集轮次迁移](../supabase/migrations/20261204000100_community_topics.sql)。迁移保留现有话题原帖，旧帖仍通过原链接和话题列表访问。回退时可部署旧代码并保留新增字段和征集记录。

启用跨站 7 位 UID 和加入代码时，按[账号编号发布与回退](../docs/account-numbers.md)执行增量迁移并设置两站功能开关。

作品讨论入口需要两端配置。导航构建设置 `VITE_COMMUNITY_URL` 为论坛 HTTPS 首页，论坛服务端设置 `COMMUNITY_NAVIGATION_URL` 为对应导航 HTTPS 首页。联调时两个服务使用同一套独立测试项目。论坛仅读取当前仍公开的导航作品，成员可以从 `/?work=<作品编号>` 发帖并返回原作。
测试站的数据库、私有附件与应用版本恢复见[依门社区备份、恢复与回滚](docs/恢复与回滚演练.md)。
