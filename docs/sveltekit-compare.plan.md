# SvelteKit 最新模板与当前项目对比

- **参考项目路径**：`docs/sveltekit-latest-compare`（原始创建于
  `/tmp/sveltekit-latest-compare`）
- **创建方式**（参照
  [Creating a project](https://svelte.dev/docs/kit/creating-a-project)，`sv` CLI `v1.12.1`）：

```bash
pnpm dlx sv create /tmp/sveltekit-latest-compare \
  --template minimal --types ts \
  --add prettier eslint \
        vitest="usages:unit,component" \
        playwright="demo:no" \
        tailwindcss="plugins:none" \
        sveltekit-adapter="adapter:node" \
        drizzle="database:postgresql+client:postgres.js+docker:no" \
        experimental="features:async,remoteFunctions" \
  --install pnpm
```

- **已跳过的范例/锁文件**：`README.md`、`pnpm-lock.yaml`、`src/routes/+page.svelte`、`src/routes/page.svelte.e2e.ts`、`src/lib/assets/favicon.svg`、`src/lib/vitest-examples/*`、`src/lib/server/db/schema.ts`。

---

## 逐文件对比

### 1. `package.json` （已完成）

- **元数据**：新项目有
  `"version": "0.0.1"`、`"private": true`；当前项目没有，改为 `"license"` 和
  `"repository"`。
- **Node / pnpm 版本约束**：新项目使用 `devEngines`（同时约束
  `packageManager: pnpm@^12.9.0` 和
  `runtime: node@^24.22.3`，`onFail: "download"`）；当前项目使用
  `packageManager: "pnpm@12.30.1"`（Node 版本由 Nix / `flake.nix` 管理）。
- **`imports` 映射**：新项目只有 `"#lib": "./src/lib/index.js"` 和
  `"#lib/*": "./src/lib/*"`；当前项目额外多了一条
  `"#lib/*.js": "./src/lib/*.ts"`（兼容 `.js` 扩展名导入 TS 文件）。
- **`scripts`**：
  - 新项目有 `"prepare": "svelte-kit sync || echo ''"`（install 时自动生成
    `.svelte-kit` 类型）；当前项目没有 `prepare`。
  - 新项目将检查拆分为 `check`、`check:watch`、`lint`；当前项目聚合在
    `check`（调用 `src/scripts/check.sh`）和 `verify`。
  - 新项目 `dev`/`preview`/`test:e2e`/`db:*`
    为标准默认命令；当前项目针对本地 PostgreSQL、`APP_URL`、多 Vitest project 和
    `drizzle-kit export` 做了定制。
- **依赖**：
  - 当前项目统一精确锁版本（`saveExact: true`），核心依赖（`@sveltejs/kit` 3.5.3、`svelte` 5.61.1、`vite` 8.4.4 等）以及
    `drizzle-orm`/`drizzle-kit`（`1.0.0-rc.6`）都比新模板默认拉取的更新；新模板把所有依赖（包括
    `drizzle-orm`、`postgres`）都放进了 `devDependencies`。
  - 当前项目额外有 `jsdom`、`@testing-library/*` 以及未被引用的历史残留文件
    `vitest-setup-client.ts`（新模板已不生成该文件）。

### 2. `vite.config.ts` （已完成）

- **`vitePreprocess()`**：新项目不再配置
  `preprocess: vitePreprocess()`（也不再直接导入
  `@sveltejs/vite-plugin-svelte`）；当前项目仍保留
  `preprocess: vitePreprocess()`。
- **强制 Runes 模式**：新项目在 `sveltekit({ compilerOptions })` 中新增了：
  ```ts
  runes: ({ filename }) =>
    filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
  ```
  当前项目未开启该项。
- **其他**：当前项目额外配置了
  `unplugin-icons`、`build.sourcemap: true`，并将 Vitest projects 命名为
  `browser` / `app` / `tooling`（新项目为 `client` / `server`）且加了自定义超时与串行策略。

### 3. `tsconfig.json` （已完成）

- **`compilerOptions.types`**：新项目是 `["$app/types", "node"]`；当前项目是
  `["$app/types", "unplugin-icons/types/svelte"]`（缺少 `"node"`），且额外开了
  `"sourceMap": true`。
- **`include`**：新项目包含
  `["src", "vite.config.ts", "prettier.config.js", "eslint.config.js", "playwright.config.ts", "drizzle.config.ts"]`；当前项目包含
  `["src", "vite.config.ts", "drizzle.config.ts", "playwright.config.ts", "tests"]`（未包含
  `eslint.config.js`，且 `"tests"` 目录实际已不存在，E2E 类型检查改由
  `e2e/tsconfig.json` 单独处理）。

### 4. `eslint.config.js` （已完成）

- **配置写法**：新项目使用 `defineConfig(...)`（来自 `eslint/config`）和
  `import.meta.dirname`；当前项目导出裸数组并使用
  `fileURLToPath(new URL(...))`。
- **类型感知规则**：新项目启用了 `ts.configs.recommendedTypeChecked` + `parserOptions: { projectService: true }`；当前项目只启用了
  `ts.configs.recommended`（无类型感知 lint）。
- **Svelte 规则**：新项目同时启用了 `svelte.configs.recommended` 和
  `svelte.configs.prettier`；当前项目**缺少
  `svelte.configs.recommended`**，只加载了 `svelte.configs.prettier`。
- **Svelte 文件解析**：新项目匹配
  `['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js']` 并配置
  `projectService: true` 和 `extraFileExtensions: ['.svelte']`；当前项目未包含
  `**/*.svelte.js` 也未配置 `projectService` / `extraFileExtensions`。
- **`no-undef`**：新项目按 typescript-eslint 建议关闭了
  `'no-undef': 'off'`；当前项目未关闭，且额外忽略了 `dist/`。

### 5. `prettier.config.js` vs `.prettierrc` （已完成）

- **文件格式**：新项目改用 ESM 的 `prettier.config.js`；当前项目使用 JSON 格式的
  `.prettierrc`。
- **`tailwindStylesheet`**：新项目为 Tailwind v4 配置了
  `tailwindStylesheet: './src/routes/layout.css'`（让
  `prettier-plugin-tailwindcss` 能识别自定义 `@theme` token 进行排序）；当前项目未配置 `tailwindStylesheet`（对应路径应为
  `./src/app.css`）。
- **代码风格**：新项目为
  `useTabs: true`、`trailingComma: 'none'`、`printWidth: 100`；当前项目使用空格缩进、默认尾逗号、`printWidth: 120`，并增加了 Markdown `printWidth: 80` + `proseWrap: "always"` 覆盖。

### 6. `.prettierignore` （已完成）

- 新项目忽略 `/static/` 和 `/drizzle/`；当前项目忽略 `migrations/`，不忽略
  `/static/`。

### 7. `.gitignore` （已完成）

- 新项目多了 `.cloudflare`；当前项目多了
  `playwright-report`、`.direnv/`、`.envrc`、`.idea/`、`.vscode/`、`.claude/worktrees/`、`*.sqlite`，且写的是
  `.wrangler/`（带斜杠）。

### 8. `pnpm-workspace.yaml` （已完成）

- 两者都有 `allowBuilds: { esbuild: true }` 和 `engineStrict: true`。
- 当前项目更严格，额外配置了
  `saveExact: true`、`minimumReleaseAge: 4320`、`minimumReleaseAgeStrict: true`
  以及 `permissions.drizzle-kit.skills: true`。

### 9. `.vscode/extensions.json` 与 `.vscode/settings.json` （已完成）

- 新项目内置了 VS Code 推荐扩展（Svelte、Prettier、ESLint、Tailwind）和
  `"*.css": "tailwindcss"` 关联。
- 当前项目在 `.gitignore` 中忽略了整个 `.vscode/` 目录，未提交编辑器配置。

### 10. `.env` / `.env.example` 与 `src/env.ts` （已完成）（已完成）

- 新项目引入了 SvelteKit 3 的 **`src/env.ts`**，通过 `@sveltejs/kit/env` 的
  `defineEnvVars(...)` 声明环境变量，并在业务代码中通过 `$app/env/private`
  导入（如 `import { DATABASE_URL } from '$app/env/private'`），同时附带 `.env`
  和 `.env.example`。
- 当前项目没有 `src/env.ts` 和 `.env.example`，通过
  `.envrc`（direnv）管理本地环境变量，并在 `src/lib/server/config.ts` 用 `zod`
  解析 `process.env`。

### 11. `drizzle.config.ts` 与 `src/lib/server/db/index.ts` （已完成）

- **驱动与连接方式**：新项目使用 `postgres`（`postgres.js`）+ `DATABASE_URL`
  连接串，在模块顶层直接实例化导出 `db`，且 `drizzle.config.ts` 开启了
  `strict: true`（未指定 `out`，默认 `drizzle/`）。
- **当前项目**：使用 `pg`（`drizzle-orm/node-postgres`）+ `PG*`
  离散环境变量，封装为 `getDatabase(config)` 工厂函数；`drizzle.config.ts`
  指定了 `out: './migrations'`、`schemaFilter: ['public']` 和 Neon `-pooler`
  替换逻辑，未设 `strict: true`。

### 12. `playwright.config.ts` （已完成）

- 新项目极简，使用 `webServer`（`build && preview`）和
  `testMatch: '**/*.e2e.{ts,js}'`（把 E2E 测试就近放在 `src/routes/` 下）。
- 当前项目将 E2E 集中在 `e2e/` 目录，由自定义 `globalSetup`、`suite-lock`
  和 fixture 启动独立部署，并配置了
  `workers: 2`、HTML 报告、trace/screenshot 及 Nix Chromium 路径。

### 13. `src/app.html` （已完成）

- 新项目新增了
  **`<meta name="text-scale" content="scale" />`**（响应系统字体缩放偏好），且不在
  `app.html` 里硬编码 favicon（改为在 `+layout.svelte` 通过 Vite 导入
  `#lib/assets/favicon.svg`）。
- 当前项目没有 `text-scale` meta，使用 `lang="zh-CN"`，并在 `app.html`
  中声明了多套 `%sveltekit.assets%` 图标、`manifest.webmanifest`、JSON Feed 和
  `og:site_name`。

### 14. `src/app.d.ts` （已完成）

- 结构一致（`declare global { namespace App { ... } } export {};`）。当前项目填充了
  `App.Error`、`App.Locals` 并声明了 `virtual:icons/*` 和 `~icons/*` 模块类型。

### 15. `src/lib/index.ts` （已完成）

- 新项目提供了占位文件以对应 `package.json` 中的 `"#lib": "./src/lib/index.js"`
  入口；当前项目 `package.json` 虽然保留了这条映射，但实际没有
  `src/lib/index.ts`。

### 16. `src/routes/+layout.svelte` 与 `src/routes/layout.css` （已完成）

- **CSS 位置**：新项目将 Tailwind 入口放在 `src/routes/layout.css`；当前项目放在
  `src/app.css`（并在其中定义了 Rosé Pine 主题和自定义 `@theme` tokens）。
- **`$props()` 类型**：新项目显式使用了
  `import type { LayoutProps } from './$types'; let { children }: LayoutProps = $props();`；当前项目未标注
  `LayoutProps`。

### 17. `static/robots.txt` （已完成）

- 新项目默认允许全部抓取（`Disallow:` 为空）；当前项目屏蔽了 `/auth/` 和
  `/console/`。

---

## 值得重点关注的差异点

1. **ESLint 配置缺口**：当前 `eslint.config.js` 缺少
   `svelte.configs.recommended`，也未启用 `ts.configs.recommendedTypeChecked` / `projectService: true`。
2. **`vite.config.ts` 可精简与加固**：新模板已移除
   `vitePreprocess()`，并默认强制开启项目级 Runes 模式。
3. **Tailwind v4 Prettier 排序**：当前 `.prettierrc` 未配置
   `tailwindStylesheet: './src/app.css'`，可能影响自定义主题类的排序。
4. **`tsconfig.json` 小问题**：`include` 中有不存在的 `"tests"`、缺少
   `eslint.config.js`，且 `types` 未包含 `"node"`。
5. **SvelteKit 3 新约定**：`src/env.ts`（`defineEnvVars` + `$app/env/private`）、`src/app.html` 中的
   `<meta name="text-scale" content="scale" />`、`package.json` 的 `prepare`
   脚本。
6. **历史残留**：根目录的 `vitest-setup-client.ts`（以及 `jsdom`
   等）在新模板中已不再需要。
