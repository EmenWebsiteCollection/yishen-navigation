# 依门社区 · 公开试玩版源码

源码以 2026-11-29 上线的第 1 版（提交 `9a4b632`）为基线，保留了自由讨论、独立帖子页、定向回复、四种排序和服务端审核。接手先读 [AGENTS.md](AGENTS.md)。[公开试玩版](https://yimen-campus-community.vjx2b5tp5x.chatgpt.site)

## 本机运行

使用 **Node.js 24**。在含 `package.json` 的目录运行以下命令。

```sh
npm ci
npm test
npm run preview
```

打开 **http://127.0.0.1:8789/**。预览先构建站点，再用内存 SQLite 执行同一份迁移和查询，打开页面会载入 8 篇公开示例。可验证列表、排序、帖子链接和回复展开。退出预览后，下次启动从示例数据开始。端口占用时可设置 `YIMEN_PREVIEW_PORT`。

本机页面使用访客身份。`npm test` 用模拟的平台身份验证发帖互回、官方角色、收藏与采纳、审核隔离和排序。真实 ChatGPT 登录由 Sites 托管。

## 源码入口

| 要改的内容 | 从这里读起 |
| --- | --- |
| 页面路由、数据请求与登录入口 | [ui/CommunityApp.jsx](ui/CommunityApp.jsx) |
| 列表、发帖窗与独立帖子页 | [ui/CommunityHome.jsx](ui/CommunityHome.jsx) · [ui/CommunityThread.jsx](ui/CommunityThread.jsx) |
| 排序规则与回答数 | [ui/feedSort.js](ui/feedSort.js) |
| 发帖、回复、权限与复核 | [server/api.js](server/api.js) |
| 审核正反例与实际规则 | [test/community.test.mjs](test/community.test.mjs) · [server/moderate.js](server/moderate.js) · [server/rule-patterns.json](server/rule-patterns.json) |
| 查询、示例、表结构与迁移 | [server/storage.js](server/storage.js) · [server/seed.json](server/seed.json) · [db/schema.ts](db/schema.ts) · [drizzle/](drizzle/) |

## 构建与托管

`npm run build` 生成 `dist/server/index.js`，Worker 同时提供页面、静态资产和 API。托管用 D1 的 `DB` 绑定。分享包里的 `.openai/hosting.json` 用 `project_id: null` 保留本机可构建配置。接手方如需部署自己的试玩站，使用自己创建并授权的 Sites 项目。

公开站点访客可以阅读，发帖、回复、收藏与采纳使用平台确认的 ChatGPT 身份，公开署名为社区昵称。普通成员为默认身份。维护者在 Sites 的服务端环境变量设置已验证的账号邮箱，多人用逗号分隔。

| 环境变量 | 授权 |
| --- | --- |
| `COMMUNITY_MENTORS` | 发布依门通讯 |
| `COMMUNITY_DEVELOPERS` | 发布开发动态 |
| `COMMUNITY_REVIEWERS` | 查看待审发言并决定通过或退回 |

开发直接使用本包内的 React、Worker 和迁移源码。提交与打包都从源码生成，账号、数据库文件和运行密钥留在各自的运行环境。
