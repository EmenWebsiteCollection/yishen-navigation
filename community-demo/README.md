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
- 顶栏「社区通知」显示未读数：有人回答帖子、追问回答、采纳回答，或版务下架、恢复、关闭回复时通知内容作者。通知只存引用，读取时按帖子和回复的当前可见性过滤，同一帖子的未读回答合并为一条；点通知回到对应回复并标为已读，「回复我的」共用已读状态。
- 顶栏「通知」是身份审核通知：身份审核待办、补交要求、通过后的邀请入口，以及未通过和已撤销的结果说明。通知只向对应账号或有权限的审核员显示，打开或刷新时读取最新状态。接受站内邀请入会后，「已通过」通知不再返回，避免已入会的人反复看到「查看站内邀请」。
- 两类通知都只在站内展示，不发送邮件或短信，也不写入任何外部渠道。通知内容只有引用、状态、跳转地址和更新时间，经服务端按当前可见性派生，接口不返回 UID、加入代码和认证截图（#270 红线）。
- 审核员按加入编号生成账号绑定的邀请函，可撤销未用邀请或停用现有成员。帖子和回复由服务端分词分流，未命中规则的直接发布，命中规则的暂存待复核。多类风险或近期多次风险待办会提级，明确命中拦截规则时提示修改。
- 启用账号编号后，审核员可在「邀请与成员」批量查询最多 10 个账号，勾选后发放或撤销未用邀请。逐项显示结果，重新查询可查看该账号最近的邀请操作。
- 试点内已发布内容可举报、撤回和下架。附件下载检查帖子、回复及上级回复的可见性。服务端还校验正式角色、写请求的来源、大小和频率。
- 审核通过后，邀请自动出现在申请人的「加入试点」页面。审核员在「身份核验 → 最近处理 → 站内邀请记录」查看发放、续领、接受和撤销记录。到期后可重发同一份邀请，当前仍有效的邀请保留原期限。
- 「活动招募」让已验证手机号的试点成员发起全社区活动，并从原帖报名或取消。已开始的活动停止报名，名额按成功登记计算。正式环境启用前，由数据库组评审[活动报名迁移](../supabase/migrations/20261204000300_community_activity_registrations.sql)。

### 活动报名的两条口径

- **手机核验**：服务端读 Supabase Auth 的 `auth.users.phone` 与 `phone_confirmed_at`，判据与主站「账号安全」页同一处代码（`shared/account-otp.js` 的 `confirmedOtpContact`）。绑定接口写的是 `phone` + `phone_confirm`，GoTrue 随之置上 `phone_confirmed_at`，所以两处看到的是同一个字段。旧账号是否算已验证（切站前的联系方式、`yimen_verified_contacts` 标记）仍由主站服务端判断，社区只取「已确认的手机号」这一步。
- **名额**：只统计仍在有效期内的成员。成员被停用（`verified_at` 置空）或邀请过期后，报名行原样保留，本人恢复资格后依旧有效，但不再占用名额；因此停用成员不会把名额永久卡死。计数与写入在同一事务里完成，先 `UPDATE activities` 取行锁再判断 `count < capacity`，重复提交由 `PRIMARY KEY(activity,owner)` 与 `ON CONFLICT` 兜住。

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

### 身份通知邮件

数据库组评审并应用 [事务邮件迁移](../supabase/migrations/20261204000200_community_identity_mail.sql) 后，在独立测试环境验收。迁移是一次性执行项，重复执行不会报错（建表、索引、函数、触发器与策略都带 `IF NOT EXISTS` / `IF EXISTS`）；没有待发事件时发信任务为空操作。迁移会在身份申请、补交要求和批准落库时记录待发送事件。邮件只包含说明与依门社区链接，读取已验证的当前邮箱，审核待办按收件审核员合并。

在社区后端和自机服务器的发信任务中设置 `COMMUNITY_IDENTITY_MAIL_ENABLED=1`。发信任务使用 `COMMUNITY_DATABASE_URL`、`COMMUNITY_NOTIFICATION_URL`（社区 HTTPS 根地址）、`COMMUNITY_REVIEWERS_IDS` 和现有发信配置。从 `community-demo/` 运行 `npm run mail:run` 处理一批，可由服务器定时任务触发。邮件的调度和重试次数独立于验证码发送。[仓库发信配置](../docs/account-otp.md#测试交接顺序) · [阿里云单一发信接口](https://help.aliyun.com/zh/direct-mail/api-dm-2015-11-23-singlesendmail)

审核员在身份核验记录打开「事务邮件」，查看等待、发信服务已接收或明确拒绝等状态。明确拒绝可在原记录上重试，最多尝试三次。网络超时等无法确认接收结果的记录标记为「待核对发信结果」，普通重试不会接收这类记录；管理员需先在阿里云发信控制台核对，确认没有投递后再点「核对后重排」把它放回队列（重排会重置该记录的尝试次数，重新走三次上限）。降级时关闭邮件开关，站内通知与邀请继续可用。

`npm run mail:run` 在一批内有发信服务明确拒绝（failed）或发送结果不明（unknown）时返回非零退出码，并打印未确认送达的条数，定时任务据此告警。没有待发事件时脚本只打印 0 条并正常退出。

#### 可选提醒开关

审核员可在「事务邮件」面板里关闭「有身份申请待审核」的提醒邮件。开关按收件人记在 `identity_mail_preferences`（迁移 [20261205000100_community_mail_preferences](../supabase/migrations/20261205000100_community_mail_preferences.sql)），没有记录时按开启处理，接口是 `GET /api/community/profile/mail` 与 `POST /api/community/profile/mail`。

- 只影响**可选提醒**（审核待办邮件）；「要求补交」「批准通知」属于事务性结果通知，不受开关影响，仍在触发时发送。
- 关闭期间产生的事件照常展开，但不会给该收件人生成待办邮件；重新开启后从下一封新事件开始恢复，历史待办不补发。
- 每个收件人只能改自己的开关，审核员之间互不影响。

#### 2 天窗口与补发

待发事件只在创建后的 **2 天窗口**内展开为投递记录，取收件地址的 `identity_mail_address()` 也只接受 2 天内的事件。定时任务停摆超过 2 天时，超期事件会被静默跳过：不报错，也不补发。排障顺序是：

1. 先确认发信任务本身在运行，并把定时任务恢复到正常频率。
2. 停摆期间创建、但仍在 2 天窗口内的事件，重新运行一次 `npm run mail:run` 即可补发。
3. 已经超过 2 天的事件不会再自动排队。需要补发时，由审核员在审核台让该申请重新走一次状态变更（例如先「要求补交」，申请人补交后再通过），新的 revision 会写入新的事件记录并重新进入队列；无法重走流程的，改用站内通知或人工渠道联系当事人。

为避免同一封邮件重复投递，系统不做自动补发。定时任务的告警只看脚本退出码，missed 事件不会被单独计数。

