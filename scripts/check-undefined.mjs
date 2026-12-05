#!/usr/bin/env node
// 检查合并后遗失的标识符（变量、组件、props 未声明却被使用）。
// 2026-12 的几次合并把 topicPanel、topicPublication、TopicBoard、visitHref 等定义冲掉了，
// 构建和现有测试都不会报错，页面打开时才白屏。这里只开 no-undef 和 react/jsx-no-undef 两条规则。
//
// 用法：node scripts/check-undefined.mjs
// ESLint 装在临时目录，不写入任何 package.json / package-lock.json。
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const versions = { eslint: "9.39.5", "eslint-plugin-react": "7.37.5", globals: "16.5.0" };
const prefix = process.env.YIMEN_LINT_DEPS || join(tmpdir(), "yimen-check-undefined");
const root = resolve(import.meta.dirname, "..");

// 扫描范围：主站、社区界面与服务端、两处共享代码。
const targets = ["src", "community-demo/ui", "community-demo/server", "community-demo/shared", "shared"];
const ignores = [
  "**/node_modules/**", "**/dist/**",
  // 未被任何模块引用的旧副本（真正使用的是 src/pages/EditWebsitePage.jsx）。
  "src/services/EditWebsitePage.jsx",
];

const load = createRequire(join(prefix, "noop.js"));
function need(name) {
  try { return load.resolve(name); } catch { return null; }
}
if (Object.keys(versions).some(name => !need(name))) {
  console.log(`安装 ESLint 到 ${prefix} …`);
  execFileSync("npm", ["install", "--no-save", "--no-audit", "--no-fund", "--prefix", prefix,
    ...Object.entries(versions).map(([name, version]) => `${name}@${version}`)], { stdio: "inherit" });
}
const importFrom = async name => import(pathToFileURL(load.resolve(name)).href);
const { ESLint } = await importFrom("eslint");
const react = (await importFrom("eslint-plugin-react")).default;
const globals = (await importFrom("globals")).default;

// 源码里有 react-hooks 的 eslint-disable 注释；给一个空规则，免得报“规则不存在”。
const reactHooks = { rules: { "exhaustive-deps": { create: () => ({}) }, "rules-of-hooks": { create: () => ({}) } } };

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [{ ignores }, {
    files: ["**/*.{js,jsx,mjs}"],
    plugins: { react, "react-hooks": reactHooks },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    languageOptions: {
      ecmaVersion: "latest", sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      // __YIMEN_PUBLIC_PREVIEW__ 由 community-demo/build.mjs 在构建时注入。
      globals: { ...globals.browser, ...globals.node, ...globals.worker, __YIMEN_PUBLIC_PREVIEW__: "readonly" },
    },
    rules: { "no-undef": "error", "react/jsx-no-undef": "error", "react/jsx-uses-vars": "error" },
  }],
});

const results = await eslint.lintFiles(targets.filter(path => existsSync(join(root, path))));
const formatter = await eslint.loadFormatter("stylish");
const output = await formatter.format(results);
const errors = results.reduce((sum, item) => sum + item.errorCount, 0);
if (errors) {
  console.error(output);
  console.error(`发现 ${errors} 处未定义的标识符，通常是合并冲突时丢了定义或 import。`);
  process.exit(1);
}
console.log(`未发现未定义的标识符（${results.length} 个文件）。`);
