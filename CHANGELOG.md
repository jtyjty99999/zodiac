# Changelog

按时间倒序记录每次迭代做了什么。每条对应一次提交（短 SHA），写清新增/调整的功能点、关键文件与行为变化。

维护约定：每次提交时在本文件顶部追加一条，写明类型、影响的模块与用户可见的变化；纯内部重构也要记录。

---

## 2026-11-30

### feat: 新增技术写作，基于命题或探索生成技术科普文章

- **新页面 `/writings` 与 `/writings/[id]`**：侧边栏新增「写作」入口；可从命题直接发起，也可在成功探索详情页点「基于此探索写作」，预填命题并锁定 harness 范围。
- **复用探索证据链**：从探索发起时注入原报告、功能支持矩阵、代码证据文件与实现细节摘录，无需重新检索代码；命题模式则用关键词匹配功能目录并补充 harness 概览。上下文统一截断，全程排除 Orca。
- **固定本地 Claude Code 生成**：写作与 AI 改稿都使用本地 Claude Code 的 WebSearch / WebFetch 联网补充使用场景、资料与 https 配图；空临时目录执行，结束后清理；禁用本地引擎时接口返回 503 与可读提示。
- **文章与社交文案**：输出标题、导语、Markdown 长文、社交摘要与 3–8 条 Thread、来源列表；生成时快照可编辑的风格提示词，事实与安全硬规则固定在服务端。
- **AI 对话改稿**：每篇文章单飞一条编辑任务，持久保存对话；改稿先返回完整新稿预览，点「应用到草稿」只更新编辑器状态，仍需手动保存。最近若干轮的要求与改动说明会带入下一轮。
- **安全渲染**：新增 `ArticleMarkdown` 与 `MermaidDiagram`，不渲染模型原始 HTML；图片与来源仅允许公网 https，非法图片降级为图注；Mermaid 使用 `securityLevel: "strict"`，仅允许简单流程图/时序图，失败降级为代码；来源链接只展示、不抓取。
- **数据与后台任务**：迁移 v7 新增 `writings`（全局一条 running）与 `writing_edits`（每篇文章一条 running）；`after()` 后台生成 + 轮询续接，stale 回收与 active 集合双重防重；删除文章级联清理对话。
- **测试与文档**：新增归一化、上下文、生成、后台任务、仓储与迁移测试，以及写作 E2E；README、`docs/usage.md`（新增第 14 节）、`.env.example` 同步说明。

### feat: 新增 harness 功能概览与趋势雷达（本次提交）

- **Harness 功能概览**：功能矩阵页为每个 harness 生成一张「功能概览」卡——AI 读取代码快照，总结该 harness 的定位与差异化实现；`path:line` 引用回到镜像逐一校验后转成固定 commit SHA 的 GitHub 链接，失效引用退化为代码片段。迁移 v5 新增 `harness_overviews`；后台生成（202 + 轮询）、每 harness 单飞、失败保留上一次成功文本。关键文件：`src/lib/overview/`（`generate.ts`、`prompt.ts`、`links.ts`、`run.ts`、`context.ts`）、`src/lib/db/repositories/harnessOverviews.ts`、`src/app/api/harnesses/[id]/overview/route.ts`、`src/components/HarnessOverviewSection.tsx`、`src/components/HarnessOverviewButton.tsx`。
- **同步队列与 mirror 稳定性**：多 harness 手动同步改为 `runSyncQueue` 串行执行，并为排队中的 run 持续刷新心跳，避免被调度器误判为僵尸运行；`git fetch` 改用 `--no-tags` 并区分超时错误，避免大仓库的 tag 枚举拖垮增量同步。`src/lib/ingest/sync.ts`、`src/lib/git/mirror.ts`、`src/app/api/sync/route.ts`。
- **趋势雷达 · 新页面 `/trends`**：侧边栏「趋势雷达」入口。用本地 Claude Code 的 WebSearch / WebFetch 扫描最近 3 / 7 / 14 天的公开讨论，AI 输出 0–100 估算热度、中文分析、可观察的 `heatReasons` 与实际来源链接；补充 GitHub 星标 / 分叉快照。关键文件：`src/app/trends/page.tsx`、`src/components/TrendScanBar.tsx`、`src/components/TrendReportView.tsx`、`src/components/TrendTrackButton.tsx`、`src/components/TrendHistory.tsx`。
- **后台扫描与历史**：迁移 v6 新增 `trend_reports`；全局单飞（进程内 active 集合 + partial unique index），`after()` 异步执行，页面轮询续接；15 分钟内未完成的行不会误回收，过期行标为失败；保留最近 30 条历史。关键文件：`src/lib/trends/run.ts`、`src/lib/db/repositories/trendReports.ts`。
- **检索与清洗**：固定 `claude-code` 引擎（其他引擎没有联网工具），提示词要求多轮搜索、只用实际见到的 URL、禁止编造互动数；输出经手工归一化：长度截断、分数 clamp、仓库 URL 过 `isValidRepoUrl`（防 SSRF）、来源链接仅允许公网 https（`sanitizeExternalUrl`）、无有效链接的条目丢弃、Orca 条目过滤。关键文件：`src/lib/trends/prompt.ts`（含 `normalizeTrendItems`）、`src/lib/validation/schemas.ts`。
- **GitHub 指标富化**：从解析出的 owner/repo 拼固定 URL，优先 `ungh.cc`，失败且存在 `GITHUB_TOKEN` 时回退 GitHub API；8 秒超时、并发 4、失败不阻塞报告。`src/lib/trends/github.ts`。
- **一键加入跟踪**：`POST /api/trends/[id]/track` 只接受条目 key，从数据库快照取仓库；按仓库幂等、slug 冲突加后缀、分支取默认分支、不触发同步。`src/lib/trends/track.ts`。
- **过滤与诚实性**：报告支持「全部 / 新增 / 已跟踪」三视图（服务端过滤并显示计数）；页面明确说明未直连 X API、热度为 AI 估算、GitHub 指标为快照；AI 摘要按纯文本渲染。
- **测试与文档**：新增 `tests/unit/trend-*.test.ts`、`tests/integration/trend-*.test.ts` 与 `tests/e2e/trends.spec.ts`；README、`docs/usage.md`（新增第 13 节）、`.env.example` 同步说明。

---

## 2026-11-20

### feat: AI 引擎支持本地 Codex 与 DeepSeek Harness（本次提交）

- **统一本地引擎层**：新增 `src/lib/localEngine/`，把「探测版本 + 无头调用 + 解析 JSON」抽成统一适配器，支持 Claude Code（`claude -p … --json-schema`）、Codex（`codex exec --sandbox read-only --ephemeral --output-last-message …`，提示词走 stdin）与 DeepSeek Harness（`dsh --profile headless "…"`）。
- **三处调用点接入**：提交评审、按功能点 AI 重审、功能探索都按「API 优先，回退所选本地引擎」执行；`analyzed_by` / 审计引擎 / 探索引擎记录具体引擎（`codex`、`deepseek`），标签与报告同步展示。
- **设置页与 API**：引擎下拉新增本地 Codex / DeepSeek Harness，三个命令输入框独立配置（`codexCommand`、`deepseekCommand`），环境状态展示每种 CLI 的可用性与版本；环境变量 `ZODIAC_LOCAL_ENGINE=off` 可一次禁用全部本地引擎。
- **文档补齐**：`docs/usage.md` 设置章节补充本地 harness 对接（安装登录、无头参数、隔离方式与差异、回退与禁用开关），README 同步引擎说明、目录结构与用例数（336）。
- **测试**：新增 `tests/unit/local-engine.test.ts`，用假可执行文件覆盖三种 CLI 的参数、stdin、结果文件与失败路径；重审与探索相关用例适配多引擎配置。
### docs: 增加版本迭代时间线与后续计划 (`2319d01`)

- 新增本文件，按时间倒序整理历次提交做了什么，并在 README 顶部加入口。
- README 新增「后续计划（TBD）」：更多 harness、任务队列、多模型评审、基线版本差异、导出增强、探索缓存、通知、部署、窄屏适配、自动 changelog。

### feat: 深挖标记支持 AI 重审自动加入与手动切换 (`879690a`)

- **自动标记**：AI 重审成功后在写入 catalog 的同一事务内把功能点标记为深挖；重审失败不改变标记。`src/lib/features/run.ts`
- **手动切换**：新增 `POST /api/features/[id]/deep-dive`，同源校验 + 限流、Zod 校验、不存在返回 404、值未变化时幂等；真实切换会提交一次带日期的基线版本。对比页页头新增「设为深挖 / 取消深挖」按钮。
- **测试与文档**：仓储层、路由行为、重审成败路径均有覆盖；README 与 `docs/usage.md` 同步说明。

### feat: 评审收敛为精简代码解读，重新分析改为后台任务并支持刷新续接 (`8c8ad36`)

- **评审口径**：从逐行翻译代码收敛为 300–600 字（复杂提交 ≤1000），固定四段：解决的问题 / 具体改动（≤3–5 条）/ 实现解读（3–5 步，只引用关键函数）/ 影响与风险。diff、文件列表截断时在 prompt 中注明「未看到的部分」。
- **重新分析**：改为服务端后台任务——进程内 active 集合去重，`after()` 异步执行，接口立即返回 202；页面刷新后按服务端状态继续显示「分析中」，完成后自动刷新。
- **启发式回退**：同步改为四段式总结。`src/lib/analysis/anthropic.ts`、`src/lib/analysis/active.ts`、`src/app/api/commits/[id]/analyze/route.ts`

### feat: 按功能点 AI 重审并生成基线，提交点评改为评审式分析 (`e60ec1e`)

- **AI 重审功能点**：读取各 harness 的代码快照，重新判断支持状态、整理实现细节与横向差异，直接写入功能矩阵并生成可回滚的基线版本；模型给出的 `path:line` 证据逐一回到镜像验证，无效引用丢弃。
- **双引擎**：优先 Anthropic API，未配置或失败时回退本地 Claude Code CLI（只读受限模式 + 临时 worktree 快照）。
- **运行记录**：新增 `feature_audits` 表记录状态、报告与版本；对比页展示最近一次重审报告并可展开查看。`src/lib/features/audit.ts`、`src/lib/features/run.ts`
- **提交评审**：改为评审式结构，评级依据功能重要性、影响面与风险，不再按改动行数加分。

### feat: 探索支持 AI 自主探索与本地 Claude Code，并以分析报告为主 (`d670eb5`)

- **双引擎探索**：设置页可二选一——Anthropic API 应用内工具循环，或本地 Claude Code CLI（只读受限模式、复用本地登录态）。
- **只读工具集**：新增列目录、读文件、grep 等受限工具与临时 worktree 快照。`src/lib/explore/agent.ts`、`src/lib/explore/tools.ts`、`src/lib/git/snapshot.ts`
- **报告形态**：以跨 harness 分析为主，代码证据默认折叠在「代码证据」中，仍可溯源到 `path:line`。

### feat: 增加功能探索模块 (`eba4555`)

- **流程**：输入命题 → 关键词提取（英文 token、中文领域词典、bigram、功能目录匹配）→ 对所选 harness 的本地镜像做 `git grep` 检索 → 生成证据片段与跨 harness 对比报告。
- **页面与 API**：`/explore` 发起与历史列表，`/explore/[id]` 详情轮询；`POST/GET /api/explorations`、`GET/DELETE /api/explorations/[id]`，僵死任务自动回收。
- **复用**：抽出通用 Claude JSON 调用 `src/lib/analysis/claudeJson.ts`，供分析与探索共用。

### docs: 增加功能使用指南与产品截图 (`ed1c063`)

- 新增 `docs/usage.md`：逐页操作说明、参数与环境变量、AI 引擎说明。
- 补充 13 张产品截图到 `docs/screenshots/`，README 增加预览与入口。

### feat: 同步运行预约与心跳，前端按 runId 轮询 (`2909e63`)

- **运行状态**：`sync_runs` 增加预约与心跳字段，防止重复同步并回收进程崩溃留下的僵死运行。
- **前端**：同步按钮按 runId 轮询状态，刷新页面不会丢失「同步中」状态。`src/components/SyncButton.tsx`

### feat: 初始化 Zodiac coding agent 追踪系统 (`d7ace75`)

- **基础能力**：bare mirror 抓取、提交入库、启发式分类/评级/摘要、按天日报与发版记录；应用内调度器与设置页。
- **功能目录**：13 个模块 / 85 个功能点的功能矩阵，实现对比视图，新功能候选与交叉检查，基线版本与 JSON / Markdown 导出。
- **工程基础**：Next.js 16 + React 19 + SQLite，seed 基线数据，Vitest / Playwright 测试体系。
