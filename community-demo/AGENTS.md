# 依门社区 · Agent 接手说明

## 先恢复上下文

1. 阅读 [README.md](README.md)，在 Node.js 24 下运行 `npm ci`、`npm test` 和 `npm run preview`。
2. 当前为 D5 试点版，从已上线的第 1 版 `9a4b632` 延伸。界面入口、运行方式及权限以本包为准。[D5 源码导读](docs/03-learning/milestone-D5-source-guide.md)
3. 正式接入的目标是依神网站汇总。先确认官方 Issue 和负责人，再按下方流程进入接入分支。[依神网站汇总](https://github.com/EmenWebsiteCollection/yishen-navigation)

源码可以先放在个人 Fork 的预览分支供协作者阅读和本机运行。开始接入主站后，按下方流程执行。

## 按原仓库流程接入

1. 在主仓库提出需求并创建或关联 Issue，将 Issue 加入对应项目看板，由项目管理组分配负责人。架构变更先在项目管理组讨论。
2. 负责人从主仓库最新 `main` 创建开发分支。新功能用 `feat/xxx`，修复用 `fix/xxx`。社区接入用 `feat/community`，可在自己的 Fork 中维护同名分支。现有本机分支仅提供主站基线。
3. 在分支实现并验证。提交主站改动前，运行 `npm run build:pages` 和 `npm test`。主站 CI 当前使用 Node.js 22，独立试玩包使用 Node.js 24。数据库改动提供迁移脚本并交数据库组审核。
4. 向主仓库 `main` 提 PR。用中文或英文写清 Issue 和 PR，将两者关联项目看板，在 PR 正文写 `Closes #实际编号`。代码审阅和测试验证通过后由维护者合并，`main` 自动部署。

[原仓库协作流程](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/README.md#L139-L157) · [提交与审核要求](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/README.md#L198-L203) · [原仓库开发规则](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/AGENTS.md) · [主站 CI](https://github.com/EmenWebsiteCollection/yishen-navigation/blob/main/.github/workflows/ci.yml)

## 从动作跟到数据

- 首页和 `/forum/帖子编号` 由 `server/worker.js` 返回同一个页面。`CommunityApp` 从地址恢复帖子和列表状态，`CommunityHome` 显示列表，`CommunityThread` 显示正文、回复和资料。
- `GET /api/community` 由 `server/storage.js` 提供公开帖子及当前账号的数据。前端用 `ui/feedSort.js` 生成四种排序，回答数按顶层回答计算。
- 发帖和回复走 `server/api.js`。试点核验、人工审核和撤下的读写规则从 [D5 源码导读](docs/03-learning/milestone-D5-source-guide.md) 开始。
- 本机预览和测试共用 `dev/local-db.mjs` 的内存库，按 `drizzle/meta/_journal.json` 应用迁移。新增表结构时同步 `db/schema.ts`、生成的迁移和相关验证。

## 继续开发时的边界

- 保留已上线的独立帖子链接、侧栏「自由讨论」、问答筛选、四种排序、追问和资料展开。界面文字以用户能直接操作为准。
- 继续做精选时，保留提问者的采纳权。已有计划是由授权维护者在每帖置顶 1 条精选回复、每个板块最多置顶 3 篇精选帖。精选功能仍待开发，先确认本轮范围再进行数据迁移。
- 接入主站使用当前修正版的界面和交互。保护导航原有登录、路由和自动发布流程。主站账号和试点账号如何对应、手机号核验如何衔接、已有讨论如何迁移需单独评审。
- 只在各自授权的环境做提交与部署。分享源码使用 GitHub 开发分支，试玩使用 Sites。托管凭据、角色授权邮箱和运行数据库只存在于各自的服务端环境。

## 交接验收

改完运行 `npm test`、`npm run build`。涉及界面时用 `npm run preview` 检查首页、自由讨论、四种排序和直接打开帖子。涉及写入时覆盖两位成员互回、官方权限与审核隔离。记录实测结果，注明哪些是模拟身份验证、哪些走过真实平台登录。
