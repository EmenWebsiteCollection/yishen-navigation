# D6 · 邀请试点与自建圈子源码导读

本机版完成试点邀请、成员读写校验、自建共享圈子和「我的动态」。管理员可生成一次性邀请链接并撤销未领取的邀请。成员能从个人动态定位回复、查看审核结果和修改重提。

## Architecture Map

- [页面](../../ui/CommunityHome.jsx)提供加入页和成员界面。[路由与状态](../../ui/CommunityApp.jsx)加载快照并处理导航。[对话框](../../ui/PilotDialogs.jsx)复用表单和帖子链接。
- [API](../../server/api.js)检查读写资格，调用[邀请逻辑](../../server/membership.js)和[审核逻辑](../../server/review.js)。[存储查询](../../server/storage.js)装配可见数据。[圈子迁移](../../drizzle/0002_trial_circles.sql)新增共享目录。

## Execution Flow

1. 审核员在审核台提交加入编号，`issueCode` 保存账号绑定的邀请码摘要。邀请链接把码放在片段里。页面把码暂存到当前标签页并清除地址栏片段，登录后回填进加入表单。`confirmCode` 在一次更新里验证并消耗邀请码。
2. `GET /api/community` 通过 `membership` 取得有效资格，再用 `snapshot` 返回会话信息。成员快照才读取帖子、回复、圈子、资料和本人历史。所有帖子视图与「我的动态」共用该快照。
3. `CircleDialog` 提交名称和简介，`createCircle` 确认资格、调用内容预筛，并按标准化名称在数据库内去重。`CommunityApp` 打开新圈子。发帖时 `write` 核对圈子 ID，再沿用帖子审核。
4. `ActivityDialog` 的「回复我的」使用快照中属于本人的主帖和回复识别收件对象，点击定位回复锚点。「我的发言」使用本人最近 100 条记录和已有审核状态。

## Key Files

| 从这里看 | 关键符号 |
| --- | --- |
| [邀请和读写](../../server/membership.js) · [API](../../server/api.js) | `issueCode`、`confirmCode`、`api`、`createCircle` |
| [快照](../../server/storage.js) · [迁移](../../drizzle/0002_trial_circles.sql) | `snapshot`、`publicReplies`、圈子名称唯一索引 |
| [页面](../../ui/CommunityHome.jsx) · [对话框](../../ui/PilotDialogs.jsx) | `CommunityShell`、`CircleDialog`、`ActivityDialog` |
| [测试](../../test/community.test.mjs) · [预览](../../dev/preview.mjs) | 模拟身份、成员隔离、邀请和圈子回归 |

## Why

资格校验放在 API，帖子直链和搜索共用受保护的快照。圈子目录独立保存，原帖子继续使用已有圈子 ID。个人动态使用同一份可见回复，撤回或下架自动从收到的回复里消失。

## Alternatives

短信服务接通后可以自动向受邀手机号发码，届时需要验证手机号与账号的真实绑定。持久通知可以支持跨设备未读状态，需要保存逐账号阅读进度。当前本机版本使用人工发放流程和现有的可见回复查询。

## Recommended Reading Order

前 10 分钟走一次邀请和建圈。接着用 10 分钟从 `api` 跟到成员校验和圈子插入。最后用 10 分钟对照 `snapshot`、`ActivityDialog` 和测试，确认撤回、下架和个人归属的处理。
