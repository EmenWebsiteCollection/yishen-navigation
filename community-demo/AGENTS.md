# 依门社区 · Agent 接手说明

## 先恢复上下文

1. 阅读 [试点日志和接手文件](docs/依门社区试点功能说明.md)及 [README.md](README.md)。在 Node.js 24 下运行 `npm ci`、`npm test` 和 `npm run preview`。
2. 当前为 D9 邀请试点，从已上线的第 1 版 `9a4b632` 延伸。界面入口和权限以本包为准。[D9 原站接入导读](docs/03-learning/milestone-D9-source-guide.md) · [D8 发布与附件导读](docs/03-learning/milestone-D8-source-guide.md) · [D7 个人主页导读](docs/03-learning/milestone-D7-source-guide.md)
3. 正式接入的目标是依神网站汇总。先确认官方 Issue 和负责人，再按下方流程进入接入分支。[依神网站汇总](https://github.com/EmenWebsiteCollection/yishen-navigation)

D9 以主仓库的 `feat/community-pilot-d9` 接入分支交接，背景和测试环境分工见 [Issue #196](https://github.com/EmenWebsiteCollection/yishen-navigation/issues/196)。

## 按原仓库流程接入

1. 在主仓库提出需求并创建或关联 Issue，将 Issue 加入对应项目看板，由项目管理组分配负责人。架构变更先在项目管理组讨论。
2. 负责人从主仓库最新 `main` 创建接入分支。新功能用 `feat/xxx`，修复用 `fix/xxx`。D9 的主仓库接入分支为 `feat/community-pilot-d9`。
3. 在分支实现并验证。提交主站改动前，运行 `npm run build:pages` 和 `npm test`。主站 CI 当前使用 Node.js 22，独立试玩包使用 Node.js 24。数据库改动提供迁移脚本并交数据库组审核。
4. 向主仓库 `main` 提 PR。用中文或英文写清 Issue 和 PR，将两者关联项目看板，在 PR 正文写 `Closes #实际编号`。代码审阅和测试验证通过后由维护者合并，`main` 自动部署。

[原仓库协作流程](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/README.md#L139-L157) · [提交与审核要求](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/README.md#L198-L203) · [原仓库开发规则](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/AGENTS.md) · [主站 CI](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/.github/workflows/ci.yml)

## 从动作跟到数据

- 首页、`/forum/帖子编号` 和 `/u/主页编号` 由 `server/worker.js` 返回同一个页面。`CommunityApp` 从地址恢复页面状态，`CommunityHome` 显示列表，`CommunityThread` 显示帖子，`ProfilePage` 显示本人或成员资料。
- `GET /api/community` 由 `server/storage.js` 装配快照，取得有效资格后才能获得社区内容。前端用 `ui/feedSort.js` 生成四种排序，回答数按顶层回答计算。
- 邀请、建圈、发帖和回复走 `server/api.js`。发帖和回复按规则分流为直接发布、待复核或先修改，附件经成员接口下载。风险复核、旧待审、举报和下架由 `server/review.js` 处理。[D8 源码导读](docs/03-learning/milestone-D8-source-guide.md)
- 本机预览和测试共用 `dev/local-db.mjs` 的内存库，按 `drizzle/meta/_journal.json` 应用迁移。新增表结构时同步 `db/schema.ts`、生成的迁移和相关验证。
- 公开试玩由 `npm run build -- --public-preview` 单独构建。页面请求走 `dev/public-preview.js`，在浏览器内用 PGlite 和示例身份复用 D9 API。部署正式试点时使用 `dist/supabase/index.js`。

## 继续开发时的边界

- 保留已上线的独立帖子链接、侧栏「话题征集」对应的原讨论帖、问答筛选、四种排序、追问和资料展开。界面文字以用户能直接操作为准。
- 继续做精选时，保留提问者的采纳权。已有计划是由授权维护者在每帖置顶 1 条精选回复、每个板块最多置顶 3 篇精选帖。精选功能仍待开发，先确认本轮范围再进行数据迁移。
- 接入主站使用当前修正版的界面和交互。保护导航原有登录、路由和自动发布流程。首轮沿用原依门账号加邀请码，由社区保存加入资格。以后启用的手机号核验由原依门账号维护。生产数据迁移和云端发版权限需按原仓库评审。
- 源码用 GitHub 试点分支交接，本机预览使用模拟账号，团队试点使用经授权的原站账号测试环境。托管凭据和角色授权只配置在服务端。

- 昵称规则与主站共用仓库根目录的 `shared/nickname.js`（#191）。`server/profiles.js` 的 `editProfile` 引用它，改规则时只改那一处，并同步主站的数据库触发器迁移。

## 交接验收

改完运行 `npm test`、`npm run build`。涉及界面时用 `npm run preview` 检查首页、话题征集、四种排序和直接打开帖子。涉及写入时覆盖两位成员互回、官方权限与审核隔离。记录实测结果，注明哪些是模拟身份验证、哪些走过真实平台登录。

主站社区入口与独立社区站共用社区源码。两处都启用后，每次发版按同一提交更新，核对两处的权限、同一帖子直达地址和跨入口发帖、回复与附件下载。两处连接同一社区后端，账号和内容共用一套数据。后续若迁移社区数据库，先验证两处都能连接新后端，再通过同一次发版切换。
