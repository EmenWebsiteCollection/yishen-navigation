# 依门社区 · 试点版源码

基于 2026-11-29 公开试玩版的源码迭代。接手先读 [AGENTS.md](AGENTS.md) 和 [D5 源码导读](docs/03-learning/milestone-D5-source-guide.md)。[此前的公开试玩版](https://yimen-campus-community.vjx2b5tp5x.chatgpt.site)

## 本版改动

- 首页把搜索、提问和自由讨论放在首屏。研招网能打开官网、进入讨论，帖子可展开关联资源并给出政策适用学校、院系、届别和出处。
- 受邀同学登录后完成手机号核验，再提交主帖和回复。所有发言先入人工审核，作者能看到原因并修改重提。
- 公开内容可举报、撤回和下架。服务端限制正式角色和审核权限，预筛违规与隐私内容，校验写请求的来源、大小和频率。

## 本机运行

使用 **Node.js 24**。在含 `package.json` 的目录运行以下命令。

```sh
npm ci
npm test
npm run preview
```

打开 **http://127.0.0.1:8789/**。预览先构建站点，再用内存 SQLite 执行同一份迁移和查询，打开页面会载入 8 篇公开示例。可验证列表、排序、帖子链接和回复展开。退出预览后，下次启动从示例数据开始。端口占用时可设置 `YIMEN_PREVIEW_PORT`。

预览默认用访客身份。模拟完整流程时，在启动前设置 `YIMEN_PREVIEW_ACCOUNTS=1`（PowerShell 用 `$env:YIMEN_PREVIEW_ACCOUNTS='1'`），用不同浏览器配置分别登录模拟同学和模拟审核员，例如普通窗口和无痕窗口。模拟审核员可在审核台生成核验码，同学在手机号核验窗填码。预览始终只监听本机，模拟身份由 `dev/preview.mjs` 提供。

## 源码入口

| 要改的内容 | 从这里读起 |
| --- | --- |
| 页面路由、数据请求与登录入口 | [ui/CommunityApp.jsx](ui/CommunityApp.jsx) |
| 列表、发帖窗与独立帖子页 | [ui/CommunityHome.jsx](ui/CommunityHome.jsx) · [ui/CommunityThread.jsx](ui/CommunityThread.jsx) |
| 排序规则与回答数 | [ui/feedSort.js](ui/feedSort.js) |
| 发帖、回复、核验与复核 | [server/api.js](server/api.js) · [server/membership.js](server/membership.js) · [server/review.js](server/review.js) |
| 审核正反例与实际规则 | [test/community.test.mjs](test/community.test.mjs) · [server/moderate.js](server/moderate.js) · [server/rule-patterns.json](server/rule-patterns.json) |
| 查询、示例、表结构与迁移 | [server/storage.js](server/storage.js) · [server/seed.json](server/seed.json) · [db/schema.ts](db/schema.ts) · [drizzle/](drizzle/) |

## 构建与托管

`npm run build` 生成 `dist/server/index.js`，Worker 同时提供页面、静态资产和 API。托管使用 D1 的 `DB` 绑定并按 Drizzle journal 顺序执行迁移。分享配置中 `project_id` 为空。部署试点时使用独立、获授权的 Sites 项目。

访客可读公开内容。发帖、回复和举报需登录并完成手机号核验。审核员把账号专用的一次性码手工发到受邀手机号。码 10 分钟有效，输错 5 次失效，核验结果 30 天内有效。站内保存核验状态、有效时间和审核员标识。公开署名为社区昵称，政策适用学校由发帖人填写。

| 环境变量 | 授权 |
| --- | --- |
| `COMMUNITY_MENTORS` | 发布依门通讯 |
| `COMMUNITY_DEVELOPERS` | 发布开发动态 |
| `COMMUNITY_REVIEWERS` | 为受邀账号发核验码、审核发言、处理举报和下架 |

角色邮箱仅配置在 Sites 服务端环境变量，多人用逗号分隔。正式试点验收使用 Sites 网关签入、独立 D1 和真实收码。运行密钥和数据库文件留在各自的环境。
