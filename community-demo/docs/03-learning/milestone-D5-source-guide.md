# D5 · 试点版源码导读

顶栏提供搜索和个人账号入口，重点帖子在首页轮播，右侧显示社区身份与圈子。资料入口在「经验与资源」。发言经手机号核验、预筛和人工审核后公开。作者可重提或撤回，其他合格成员可举报，审核员可下架。

## Architecture Map

- 页面壳、资源和响应头由 [Worker](../../server/worker.js) 提供。React 界面读取 API，页面内容以文本和经过验证的链接渲染。
- [写入入口](../../server/api.js) 校验请求并分发。[核验模块](../../server/membership.js) 管账号与码，[审核模块](../../server/review.js) 管审核、处置与流水。
- [D1 查询](../../server/storage.js) 按权限组装公开内容及自己的记录。[增量迁移](../../drizzle/0001_community_pilot.sql) 保留原帖子与回复。

## Execution Flow

1. 审核员在审核台生成账号绑定的码，发到受邀手机号。受邀同学确认后，新发帖、回复与举报通过服务端资格校验。
2. 提交主题或回复 → `api.write` 校验字段、检查内容、按提交标识去重 → D1 待审 → 审核员通过 → `snapshot` 返回公开内容。被退回的内容通过作者自己的记录重开表单。
3. 举报 → 审核台 → 保留或下架。作者撤回、审核员下架时，状态和流水在同一事务提交。公开回复还要求主帖和祖先回复可见，列表、搜索、详情、资源关联共享查询结果。

## Key Files

| 文件 | 关键入口 |
| --- | --- |
| [CommunityApp.jsx](../../ui/CommunityApp.jsx) | `sync`、`compose`、`revise`，把路由、弹窗与 API 接起来 |
| [CommunityHome.jsx](../../ui/CommunityHome.jsx) · [CommunityThread.jsx](../../ui/CommunityThread.jsx) | `CommunitySearch`、`HomeHighlights`、发帖表单、独立帖子和追问 |
| [PilotDialogs.jsx](../../ui/PilotDialogs.jsx) | `ProfileDialog` 展示本人账号状态。`InboxDialog` 从已可见的帖子、回复和本人归属中找出直接回复，调用原帖子路由的回复锚点 |
| [membership.js](../../server/membership.js) | `identity`、`issueCode`、`confirmCode` |
| [review.js](../../server/review.js) | `reviewItem`、`handleContent`、`changeDecision` |
| [storage.js](../../server/storage.js) | `publicReplies`、`snapshot` |
| [community.test.mjs](../../test/community.test.mjs) · [preview.mjs](../../dev/preview.mjs) | 模拟账号回归和本机浏览器入口 |

## Why and Alternatives

- 沿用平台登录与一个 D1 Worker。发言资格用账号绑定的码，审核员把码发到邀请时确认的手机号。自动短信需要可用通道和独立配置。手机号核验确认收码能力，政策适用学校由发帖人填写。
- 规则先挡手机号等隐私、违规招揽和明显危险内容，人工决定其余内容能否公开。全量待审增加人工成本，但试点发言量小。规则和审核状态参考 [Discourse Watched Words](https://meta.discourse.org/t/watched-words-reference-guide/241735)，视觉沿用依门 Demo。
- 线上权限依靠 Sites 网关确认身份。页面 CSP 限制脚本与连接，正文渲染为文本，写入再校验同源、长度和频率。外部服务接入无发言授权，自动生成内容仍可能由真实账号粘贴提交，由人工审核负责判断。

## Recommended Reading Order

用 30 分钟先跑 [本机预览](../../README.md#本机运行)，用 10 分钟从首页提交一次发言，10 分钟跟核验和审核的服务端调用，最后 10 分钟对照 `publicReplies` 和测试理解撤回、下架与隐私。
