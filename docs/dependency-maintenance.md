# 依赖与工作流维护流程

对应 #249。目标是让 Actions、主站依赖和社区依赖的变化都有记录、可复核，而不是自动升级了事。

## 工作流

- 所有第三方 Action 都固定到完整提交 SHA，行尾注释写对应版本，例如
  `actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`。
  升级时由 Dependabot 同时改 SHA 和注释；手动升级请用 `git ls-remote --tags https://github.com/<owner>/<action>.git` 核对标签对应的提交。
- 每个工作流顶部都声明 `permissions: contents: read`。只有 `deploy-pages.yml` 的 `deploy` job 额外拿到 `pages: write` 和 `id-token: write`。
- `ci.yml` 用 `pull_request` 触发，fork 来的 PR 拿不到 Secrets，也没有写权限；`actions/checkout` 设了 `persist-credentials: false`，后续步骤拿不到仓库令牌。
- 发布（`deploy.yml`、`deploy-pages.yml`）只在 `main` 的 push 和手动触发时运行，不会被 PR 触发。

## 依赖评估

| 环节 | 工具 | 结果在哪 |
| --- | --- | --- |
| PR | `ci.yml` 的 `dependency-review` job | PR 检查结果。新增依赖带 high 及以上漏洞时失败。需要仓库开启 Dependency graph（Settings → Code security），未开启时该 job 只写警告并跳过 |
| 每周 | `.github/dependabot.yml` | Dependabot PR。主站、社区、Actions 分开；生产和开发依赖分组；大版本不自动提 |
| 每周 | `dependency-audit.yml` | 运行摘要。主站和社区各列生产依赖、全部依赖两份 `npm audit` |

Dependabot 的 PR 和普通 PR 一样，要过 `ci.yml` 的构建和测试才能合并。

## 延期记录

暂不处理的审计结果记在下表，写清楚原因、负责人和下次复核时间。复核时更新这张表，不要删旧行，改「状态」。

| 发现日期 | 范围 | 包 | 等级 | 原因 | 负责人 | 复核时间 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-05 | 主站生产 | `react-router` / `react-router-dom` 6.x | high（GHSA-x8j4-g9rr-8j87 等 5 条） | 修复版本只在 7.18.3 及以上，需要从 v6 升到 v7 大版本，要单独评估路由改动 | 待认领 | 2027-01-05 | 待评估 |
| 2026-12-05 | 主站开发 | `vite`、`esbuild`、`nanoid`、`source-map-js` | high / moderate | 只在本地开发和构建时使用，不进入发布包；修复需要升级 vite 大版本 | 待认领 | 2027-01-05 | 待评估 |
| 2026-12-05 | 社区开发 | `drizzle-kit` 依赖的 `esbuild`、`@esbuild-kit/*` | moderate | 只在本地生成迁移时使用 | 待认领 | 2027-01-05 | 待评估 |

基线：2026-12-05 按锁文件 `npm audit` 的结果。主站生产依赖 2 个包（1 high、1 moderate），全部依赖 6 个包；社区生产依赖 0 个，全部依赖 4 个 moderate。#249 记录时主站生产依赖还是 2 个 moderate，之后 react-router 新公布了一条 high。

## SBOM

需要时在 GitHub 仓库 Insights → Dependency graph → Export SBOM 导出，导出结果对应当时默认分支的锁文件。它是锁文件清单，不等于线上实际部署的库存。
