# Changelog

本文件记录本项目的显著变更。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

> 说明：本项目在开源前有约 4 个月的内部开发历史（377 个提交）。那次历史的变更
> 记录未逐条回填到本文件——开源首个版本起，本文件开始逐版本维护。

## [Unreleased]

### Changed

- **出站防护与失败分类归位到 guardx（分层对齐）**：`netguard`（出站 SSRF 守卫）与
  `toolfail`（工具失败分类）的判据语义属**工具治理 / 执行安全**概念域，与编排
  无关，故自 `github.com/yi-nology/goagent-kernel` 迁入
  `github.com/oagentkit/guardx`（kernel v0.73.0 起对应包已整包移除）。本仓 import
  随之切换：
  - `internal/vcs/cloneurl.go`：`goagent-kernel/netguard` → `oagentkit/guardx/netguard`
  - `internal/ocr/{failure.go,runner_errors.go,failure_test.go}`：
    `goagent-kernel/toolfail` → `oagentkit/guardx/toolfail`
  - 判据**零破坏**：`netguard.Allow` 字段逐字未变（`Private` / `Loopback`）；
    guardx v0.24.6 → v0.29.0 的 7 个包（egress / logredact / injectband /
    invoke / sandbox / wire / toolfail）导出面**零删除**；`netguard.NewTransport`
    的签名变更（返回 error）本仓未调用，不命中
  - `architecture-policy.yaml` 同步：`ocr` / `vcs` 两个模块迁后不再依赖
    goagent-kernel，撤下 `ext:github.com/yi-nology/goagent-kernel` 登记——
    声明面与事实面对齐（`service` / `progress` 仍消费 kernel，登记保留）
- **依赖升级**：guardx v0.24.6 → **v0.29.0**、oekit/pkg v0.54.0 → **v0.59.0**
  （随 guardx 的 MVS 地板被动抬升；pkg v0.54.0 → v0.59.0 区间唯一破坏项是删除
  已废弃的 `toolname` 包，本仓未使用，其 12 个在用子包导出面零破坏）
- **依赖升级：goagent-kernel v0.34.1 → v0.73.0**（编排内核跨 40 个版本对齐当前
  上游）：本仓消费的三个包导出面**零破坏**——`eventbus`（113 → 152 条，纯新增
  `Hub` / `DurablePublisher` / `Tailer` 等）、`budget`（57 → 57 条，逐条相同）、
  `statemachine`（23 → 29 条，纯新增 `Valid()` / `AllStepTypes()` 等）。
  go.mod 净变动只有 kernel 一行（另有一条已无用的 `oagentkit/runtime` indirect 被
  `go mod tidy` 摘掉——本仓消费的 kernel 包不依赖 runtime）。
  架构门禁改用 kernel v0.73.0 的判据（`cmd/archcheck`）重跑，宿主 policy 全绿

### Fixed

- **OCR 子进程 stderr 被截断 ⇒ 永久失败被误判成可重试**：runner 此前先
  `cmd.Wait()` 再等 stderr 扫描收尾，而 os/exec 的 `Wait` 会**关闭 pipe 读端**
  （官方文档明说不可先 Wait 后读）——CI 上表现为
  `ocr stderr scanner error: read |0: file already closed`，stderr 文本整段丢失，
  失败分类落到缺省「可重试」，于是 DNS 解析失败这类**永久失败也会多跑一轮**
  （`TestRunner_DirectRun_AttemptCounts/permanent_failure_runs_once` 判红）。
  该竞态自 2026-07-01（e8cbd8c）引入，本轮由依赖升级后的 CI 撞出。
  修法：先等 stderr 读到 EOF（`stderrDone`）再 `Wait`；上界由 attempt ctx 兜底
  （ctx 到期时进程被杀、管道随之关闭），不引入新的挂起路径。

## [0.7.1] - 2026-12-31

修复评审链路三处缺陷（#30 / #31 / #32，PR #33）：扫描任务与评审队列的归属隔离、
scope 阶段失败的工作区泄漏、风险标题的多字节 UTF-8 截断。

### Fixed

- **异步仓库扫描与评审 worker 共用 reviews 队列（#30）**：`ClaimQueued` /
  `FailStaleRunning` / `RequeueStale` 统一排除 `callback_mode = 'scan'` 的扫描行
  （`internal/repository/postgres/review.go` 的 `scanQueueExclusionClause`）——
  扫描行归进程内 goroutine 所有，worker 认领后只会当「重启遗留扫描」判失败并错写
  scan 目标 commit status。同时 `runDetached` 新增 `onAbort` 回调：排队等并发槽
  期间请求 ctx 取消时，`scanAsync` 用独立短超时 ctx（`scanAbortPersistTimeout=10s`）
  调 `recordScanFailure` 写终态 failed + 原因（此前只记 WARN 就 return，记录永久
  滞留 queued）。回归：`TestScanAsync_QueuedCancelConvergesTerminalState`、
  `TestReviewRepo_ClaimQueued_SkipsScanQueued`、`TestReviewRepo_StaleReap_SkipsScan`。
- **scope 阶段失败泄漏已克隆工作区（#31）**：`pipeline.Run` 改具名返回值，defer
  在所有返回路径（含早退失败）装配 `out.Cleanup`；工作区清理闭包在 Step 1
  Prepare 成功后立即登记（原登记在 rules 之后，scope 失败拿不到清理）。
  `eino.Executor` 的 `defer out.Cleanup()`（nil 保护）提前到错误分支之前，
  失败返回同样执行已登记清理。回归：`TestPipeline_ScopeFailure_ReturnsWorkspaceCleanup`。
- **`argusFindingTitle` 按字节截断切坏多字节 rune（#32）**：改按 rune 计数 +
  `strutil.Truncate` 截断（rune 边界、总长含省略号 ≤120 rune），首句分支同样按
  rune 判定，不再生成非法 UTF-8 标题。回归：`TestArgusFindingTitle_UTF8Safe`。


## [0.7.0] - 2026-11-13

仓级兼容垫片清仓：删 `internal/service/review/report.go` 里转发 `internal/domain/scoring`
的全部向后兼容别名，消费方直连真身（**BREAKING**）。

### Removed

- **`service/review` 的 scoring 转发别名（BREAKING）**：常量 `OCRStatusSuccess` /
  `OCRStatusTimeout` / `OCRStatusSkipped` / `OCRStatusCompletedWithErrors`、
  未导出转发 `isOCRComplete`、`CountDiffLines` / `CountDiffFiles` 全部删除
  （scoring 包抽取时留的兼容面，零逻辑）。**下游要做什么**：仓外若有 import
  `internal/service/review` 使用上述别名的代码，改 import
  `internal/domain/scoring` 同名符号（`isOCRComplete` 对应 `scoring.IsOCRComplete`）。
  仓内消费方已全部直连：`internal/eino/executor.go` 4 处调用点、
  `BuildReport` 内部、`report_test.go`。
- `internal/domain/review/ocr_aliases.go` 是正式接口定义非垫片，**不动**。

## [0.6.0] - 2026-11-13

三组织依赖吃到 2026-11-12 上游发布列车的 issue 修复红利（oekit / oagentkit /
yi-nology 全量对齐最新版），`agent-harness` 上游更名 `goagent-kernel` 随之全仓
切换；反代拓扑真实客户端 IP 与忽略路径校验两处加固一并落地。

### Added

- **可信反向代理配置 `proxy.trusted_proxies`**：部署通常在 nginx 之后，middleware
  v0.14.1 起访问日志来源 IP 为 fail-closed（只认 TCP 对端地址、不采信任何代理头，
  本仓 0.5.2 已随升级生效）——不配置则来源 IP 全部退化成 nginx 容器地址；填入可信
  网段后访问日志与限流按**真实客户端 IP** 解析与分桶（XFF 只在可信来源下采信）。
  非法条目**启动即报错**——静默跳过会让「配了却没生效」与「没配置」同形
- **ignore_paths glob 保存侧校验**：`pathx.MatchesPath` 对非法 pattern 静默吞错
  （坏 glob 永不生效且无任何提示），全局设置与项目策略两条写入口现在保存时
  fail-loud；评审时对存量坏 pattern 每次 Evaluate 打 WARN（不随 findings 数量放大）
- **SQL 日志列级脱敏**（gormx #106）：Trace 日志绑定值对 token / webhook_secret /
  auth_token / api_key / token_hash 列替换为 `***`，封堵写路径的日志泄密面
- 记忆捕获后台协程改用 `async.GoDetached`（保留 parent values 与 trace_id，
  替代手搓 `WithoutCancel`+`GoSafe` 三件套）

### Changed

- **依赖升级到 2026-11-12 上游最新**：
  - oekit：pkg v0.42.0 → **v0.47.0**、middleware v0.16.2 → **v0.18.0**、
    workflow v0.3.12 → **v0.11.1**、logx v0.9.2 → **v0.10.0**、core v0.14.0 → **v0.15.1**、
    kitx v0.6.2 → **v0.9.1**、network v0.9.2 → **v0.10.3**、concurrency v0.32.0 → **v0.34.1**、
    hertz v0.11.4 → **v0.11.6**、gormx v0.11.12 → **v0.11.15**、metrics v0.2.3 → **v0.3.1**、
    bootstrap v0.7.5 → **v0.7.10**、tracing v0.3.10 → **v0.4.3**、
    registry/nacos v0.1.13 → **v0.1.14**（nns / registry / nacosimpl 同步对齐）
  - oagentkit：guardx v0.24.1 → **v0.24.6**、llm v0.21.8 → **v0.21.12**、runtime / textx 随升
  - yi-nology：**agent-harness 更名 goagent-kernel**（上游 v0.31.0 BREAKING）——
    全仓 import、archcheck 调用与 architecture-policy.yaml 切到
    `github.com/yi-nology/goagent-kernel` **v0.34.1**；agent-memory v0.11.0 → **v0.12.1**、
    go-git-platform v0.124.0 → **v0.131.0**、go-gitcode v0.15.0 → **v0.17.0**、
    go-gongfeng v0.3.1 → **v0.4.0**（钉住：v0.5.0 的 API 变更与 go-git-platform
    v0.131.0 不兼容，编译不过）
  - `go` 指令随 goagent-kernel 的安全地板由 1.27.3 抬到 **1.27.4**；pgx 随 MVS → **v5.13.0**
- 上游修复红利（择要）：middleware 来源 IP fail-closed 与一键栈演进
  （#177/#179/#180/#182）、pkg 29 单修复批（#383-#413，含 #104 配置解析失败
  静默跳过的教训）、logx v0.10.0 原子级别闸门与 JSON 热路径去分配（#161-#172）、
  core 15 单修复批（#138-#150）、concurrency `GoDetached`（#155/#211）、
  hertz clientip 预构造解析（#174）
- 架构门禁接入 goagent-kernel 新规则 **harness-subprocess-egress**：8 个子进程
  启动点全部在 `architecture-policy.yaml` 的 `egress_paths` 段登记（如实
  `unrestricted`——本仓无出口代理强制面）；4 处全量环境继承按 `childEnv`
  denylist 设计登记带到期日（2027-05-13）与拆除条件的例外

## [0.5.2] - 2026-11-11

### Fixed

- **GitHub/GitCode 的 clone URL 不再被自身守卫必拒（#7）**：BuildCloneURL 对这两个
  平台的 API 基址做 **host 级**改写（api.github.com → github.com、
  api.gitcode.com → gitcode.com），而 ValidateCloneURL 拿**未改写的** cfg.BaseURL
  比 host——官方默认配置（前端/SDK 给的就是 api 基址）下每次评审都在 clone 前被
  自己的守卫拦下（`clone 目标 host 不匹配`）。改写收敛为单一真相源
  `cloneBaseURL`，Build 与 Validate 共用：守卫比的就是拼 URL 时用的那个基址。
  附带：sameHost 的 host 比较改为大小写不敏感（注释一直声明 DNS 口径，实现却在
  用 == 逐字节比较）；新增回归不变式测试——平台拼出的 clone URL 必须能通过自己
  的守卫（host 改写命中与不命中两态），守卫对陌生 host 的拒绝能力不放松。

### Changed

- `go get -u ./...` 全量依赖升级：oekit 系（pkg v0.42.0、hertz v0.11.4、
  bootstrap v0.7.5 等）、guardx v0.24.1、llm v0.21.8、mcp-go v1.5.0、eino
  v0.9.23、pgx v5.12.0 等；go 指令维持 1.27.3。`go test -race ./...` 全量
  通过，无破坏性升级需要钉回。

## [0.5.1] - 2026-11-09

### Fixed

- MCP/REST 出站同源重定向钳制：GO-2026-6911（mcp-go SSRF，上游 Fixed in: N/A）自持缓解——跨源 Location 拒绝、Bearer 凭证不外带、同源跳数上限 3（#4）

## [0.5.0] - 2026-11-07

「没审成」与「审了没问题」从此可分辨：base SHA 解析失败、diff 获取失败一律
fail fast 走 error 终态，不再产出零意见的「成功」评审；line=0 findings 的
下游逐面显式化（patch 入口 scan 门禁 + 统计分母 + 摘要未锚定计数）。

### 修复

- **base SHA 解析失败不得静默空跑报 success（#1）**：生产实测（2026-11-06）
  PR 评审链路对已检出同分支的工作区 clone 执行 Fetch 被拒（`refusing to
  fetch into branch`，根因 go-git-platform#37 已修）→ base SHA 解析失败 →
  diff 为空 → 评审照跑并报 success + gate passed，`complete=false` 只藏在
  report 内层——「没审成」与「审了没问题」不可分辨。三处 fail fast：
  - 平台显式给的 `apiBaseSHA` 解析失败直接报错，不再静默滑到 target 分支
    启发式（那会产出对照错误基线甚至空 diff 的评审）；
  - 兜底链终点新增 `base==head` 守卫：diff 必空，报错而非空跑成功；
  - SHA 模式 `git.Diff` 错误不再吞掉（此前 diff 留空继续跑）。
  失败经既有 failure 路径落 error gate / StateError 终态，监控与回调可见。
- **line=0 findings 的下游处理（#2）**：
  - **patch 入口 scan 门禁**：scan 评审无 PR diff 锚定，行号不可信——
    HTTP preview/apply 与 MCP `get_suggestion_patch` 三入口经
    `suggestion.CheckPatchEligible` 明确拒绝（此前 BuildSuggestionPatch
    逐条静默跳过 `missing valid line`，调用方拿到近乎空 patch 不知原因）；
  - **统计分母显式带出**：MCP `get_review_findings` 输出新增 `locatable`
    （line>0 计数）与 `total` 并列；评审摘要新增 `Unlocatable findings`
    行——行内评论/patch 只覆盖有有效行号的部分，读者需要知道这个差值；
  - 行号兜底的产品决策落定：解析层 start→end 兜底保留（scan 无行号时
    尽力锚定），writeback 无效定位照旧丢弃但摘要可见（Unlocatable 行）。

### 变更

- **deps: go-git-platform v0.100.0 → v0.117.0**——#37 根因修复线
  （v0.116.0 native Fetch 显式 refspec + v0.117.0 refspec 透传兼容），
  base SHA 解析的生产事故形态在上游闭环。



## [0.4.0] - 2026-11-06

多副本部署落地 + 结构债清零：租约单例化让多副本部署形态安全，archcheck
结构欠账全部销账，并补齐此前漏同步的 LLM 探活防抖与就绪探针测试。

### 新增

- **多副本部署支持**：`job_leases` 租约表（TTL 内单持有者）单例化 Argus
  兜底轮询、记忆维护循环与 worker 启动回填（双跑 = 意见/通知/commit status
  双写）；`memory_namespaces` 注册表落库（原进程内登记表多副本分裂、重启
  丢失）；进度 WebSocket 在 tracker 缺席（评审跑在另一副本）时降级轮询
  session 持久层，粗粒度进度全局一致
- `deploy/k8s/`：Kubernetes 部署 manifests（PostgreSQL StatefulSet + review-service +
  mcp-server + review-frontend），含生产实测注意项——探针必须 `tcpSocket`（`/healthz`
  含 LLM 可用性检查，作 liveness 会把配额尽时的好端在 pod 无限重启）、前端容器自带
  `/api` 反代（Service 名必须为 `review-service`）、离线集群 `ctr -n k8s.io` 导入镜像

### 修复

- `deploy/nginx.conf`：`/api`、`/swagger/` 等反代改为静态 `proxy_pass http://review-service:8080`，
  移除 Docker 内置 DNS 的 `resolver 127.0.0.11` + 变量式 upstream——k8s 里无此 DNS，
  且 nginx `resolver` 不使用 search 域、coredns 拒绝裸名查询，动态解析在 k8s 下全量
  502；静态解析在 k8s（ClusterIP 恒定）与 compose（docker DNS 解析容器名）两种形态
  下都正确
- **LLM 探活防抖补齐**（此前漏随开源同步）：单次探活失败降为 Warn 留痕，
  连续 3 次（≈90s）仍失败才 Error 红灯——探活是趋势信号，不应被 DNS 路径
  的单次抖动打红（成功即清零）
- 就绪探针测试补齐（`internal/readiness`）：fakeDial 编排拨号替身覆盖
  Bearer 前缀、自定义头与超时路径
- **前端日期控件修复**：Element Plus 2.14 的 `theme-chalk/el-date-picker.css`
  是 0 字节空文件，须引 `el-date-picker-panel.css`——此前 Argus 审查、项目报告、
  报告详情三页的日期控件按原生控件裸渲染
- **Argus 审查页筛选栏修复**：el-select 无宽度约束会被 flex 拉伸挤瘪同排
  输入框，显式定宽并允许换行；Git 平台页补 `InfoFilled` 图标 import

### 变更

- **结构债清零**（archcheck 报告 0 欠账）：`SettingsHandler` god object（44 方法，
  阈值 30）按 settings 域收敛为 9 个子 handler（每域只持自己的 deps，biz/router
  包级委托名不变）；`service_test.go`（1274 行 > 800）拆为 mocks + create +
  lifecycle/scan 三个聚焦文件
- 依赖升级：`agent-harness` v0.6.5 → **v0.15.0**、`agent-memory` v0.6.0 → **v0.9.0**、
  `go-git-platform` v0.100.0 → **v0.113.0**（全部零源码适配）

## [0.3.0] - 2026-10-29

控制台改版与已知缺陷收口：把机器占位串从中文界面里清干净，修掉周报通过率与
进度 WebSocket 两处实打实的缺陷，并补齐 Gerrit 的回归测试。

### 控制台（界面修复）

- **机器占位串不再漏出英文**：控制台是中文界面，但入队 / 取消 / 扫描失败 /
  进度完成的审计消息、门禁原因、argus 裁决仍是英文，中文界面里夹着
  「review queued via webhook」这类原始串。
  分工明确：**Message 与门禁原因只面向人**，后端直接写中文；**Summary 同时是
  API 字段**（MCP 工具输出给 agent 用），保持机器可读的英文，由展示层翻译
  （`frontend/src/utils/reviewText.ts`）。映射表原先只覆盖
  `persistence.go` 的 `"review " + status` 一族，create / requeue /
  scan_orchestrator 的固定串与 argus 裁决串全漏——已补齐，升级前写下的
  历史行也一并翻译。
- **未知状态不再直出原始枚举**：后端新增状态而前端尚未同步时，界面会出现
  `success_with_publish_failed` 这类英文枚举混排（曾经真实发生过）。状态 /
  阶段 / 步骤状态三张表的兜底文案都改成人能读懂的。
- **`success_with_publish_failed` 与 `success` 区分开**：评审本身成功、但评论
  回写失败，此前与「已完成」同色，用户会以为评论已经发出去了。
- **审查 ID 取尾不取头**：ID 是 ULID，前 8 位是时间戳（同一时间创建的记录
  头部几乎一样），取头会让一列记录看起来完全相同。
- **token 数缩写去小数尾零**：776.0k → 776k。
- **品牌标识重做**：盾牌轮廓 → 放大镜（审查 / 检查代码的语义更贴切）；渐变
  id 按实例唯一——同一页面可能同时渲染多个标识（登录页的桌面/移动两处），
  固定 id 会让后一个实例复用前一个的定义。

### 缺陷修复

- **周报贡献者通过率重复放大 100 倍**：PassRate 已是百分数（仓储层把 SQL
  比值 ×100 后的值透传上来），导出 Markdown 时又乘了一次 100，表格里写成
  10000%。新增 `report_service_test.go` 钉住：仓储给 85.0 就该渲染 85%。
- **进度 WebSocket 被判跨站而 403**：同源校验拿 Origin 的 host:port 与 Host
  头严格比对，而 nginx 的 `$host` 会剥掉端口，凡是带端口的访问
  （`http://<ip>:8091`）都被判跨站，实时进度流直接断掉——实测 `$host` → 403，
  `$http_host` → 101。改用 `$http_host`。
- **配置内容非法时静默降级成空配置**：配置文件**不存在**不是错误（回落默认
  值），但**存在且内容非法**（未知键 / 解析失败）此前被静默吞掉，服务带着
  空配置继续启动，把「哪个键写错了」推迟到更远的地方才暴露。现在启动即失败。
- **静态资源权限 0600 导致容器内 403**：源文件权限被带成 0600，nginx worker
  读不到（实测 `frontend/public/icons.svg` 曾因此 403）。
- **SPA 入口缓存发版后引用已删除的旧 chunk**：入口改为协商缓存，带内容哈希
  的静态资源长缓存。

### 收编 oekit 原语

字符串截断（`stringx.TruncRunes`，按 rune 而非字节，避免腰斩多字节字符后产出
非法 UTF-8 进 prompt）、OCR 重试与退避（`concurrency/retry`）、LLM 宽容 JSON
解析（`pkg/jsonrepair`）、OCR settings 缓存（`pkg/cache`，过期判定注入假时钟
即可确定性驱动，无需 sleep）分别收编到单一实现，本地不再各写一份。

### 测试补齐

- Gerrit 的回归测试此前只随内网仓发布，开源仓缺少 `provider` 与 `writeback`
  两层的用例——本次补上，注册与写回路径都有测试钉住。

## [0.2.1] - 2026-10-22

Gerrit 平台支持与产品文档重写：把「支持 Gerrit」从文档里的声明变成真能配、真能跑的能力，
并按 AI Code Review 的产品定位重写了功能介绍与截图。

### Gerrit 平台支持

Gerrit 此前**只实现了客户端、没有打通平台注册**——`AddOrUpdate` 无条件调用 SDK 的
`provider.NewProvider`，而 Gerrit 不在 go-git-platform 的 backend 列表里，
于是保存 Gerrit 平台必然失败（`platform not registered`），配置进不了 `configs`，
`HasProvider` 恒为 false，评审编排层判定「平台未配置」，整条链路根本不会启动。
控制台的下拉里也没有 Gerrit，用户连选都选不到。

现在：

- **平台注册**：`usesSDKBackend()` 识别出 Gerrit 后不创建 SDK provider，
  改为建立独立的 go-gerrit 客户端并登记配置（clone URL / token / SkipTLS 都从
  `configs` 读，缺了会退化成「无凭据 clone 空 URL」）。
- **客户端热更新**：`ClientHolder` 下沉到 service 层，平台配置变更后写回路径
  立即生效，不用重启进程；平台被删除/禁用时一并清掉客户端。
- **写回适配器无条件注册**：不再因为「装配时还没配 Gerrit」而跳过注册，
  之后在控制台补上即可生效。
- **连接测试**：走 Gerrit 自己的 `accounts/self`（认证 REST API 的 `/a/` 前缀），
  顺带带出认证用户名。
- **clone URL**：认证 clone 用 `/a/` 前缀，多层 project（`group/project`）也带全。
- **控制台**：Git 平台配置页新增 Gerrit 选项与取 Token 指引。

注册路径由 `TestAddOrUpdateGerrit` 钉住（回退修复即失败）。

### 产品文档与素材

- `docs/FUNCTIONAL_OVERVIEW.md` 重写：产品名统一为 **AI Code Review**，支持平台更新为
  **8 个**（GitHub、GitLab、Gitea、Forgejo、Gitee、GitCode、腾讯工蜂、Gerrit），
  新增 Gerrit 专章——为什么它是例外、注册路径怎么走、diff 为什么从 git 算、
  webhook 为什么独立归一化。
- `docs/assets/screenshots/` 换为 16 张新截图（本地真实运行的控制台实拍，1920 宽）。
- `scripts/seed-demo.sql`：一键灌入合成演示数据（`acme/*` 仓库名、机器人提交者、
  `*.example.com` 地址），任何人 clone 后都能复现截图，不含真实代码或客户信息。

### 修复

- Gerrit 移植时模块路径改写（内网域名 → `github.com`）打乱了 import 分组，
  未过 `gofmt` 检查，CI 的 Check formatting 报红——已修正。
- 公共树清理：移除制作工具链（宣传片渲染工程、一次性移植脚本）与内含内网域名映射的
  截图脱敏工具；根 `.gitignore` 加 `*.mp4` 守卫，成片一律不进仓库。

## [0.2.0] - 2026-10-21

架构解耦与库接入深化：把「层级规则」从散文变成 CI 可执行断言，并把散落在
各层的手搓实现收进 oekit / agent-harness 家族。150 文件，+3275/−953。

### 架构门禁（新增）

新增 `architecture-policy.yaml`，用 `agent-harness/archcheck` 做**可执行断言**
——此前层级规则只写在 AGENTS.md 里，靠人记、靠 review 靠不住，散文会随人手
改动而失效，而失效之后没人知道它曾经存在。

- **error 级规则**（违反即 CI 红）：领域层不得依赖 infra / 兄弟包；service 层
  不得 import ORM 与仓储实现；handler 不得直连 PostgreSQL 实现；router 不得
  碰仓储或服务；生成代码（`biz/model`）不得引入手写依赖。
- **接入 `make check` 与 CI**：独立 job 跑（它要编译门禁工具并扫全仓，与
  后端 job 叠在同一台 runner 上会推高峰值资源）。
- **棘轮只收紧**：每还清一笔欠账就把对应规则从 warn 升为 error。**0.2.0
  发布时门禁已无 warn 级欠账——9 条规则全部是 error 级。**

### 依赖方向修正

- **引擎层降级为纯适配层**：评审的**前置编排**（克隆工作区 → 项目策略 → 文件
  过滤 → 规则合并 → 记忆召回 → OCR 执行参数）此前住在 `internal/eino`（引擎
  适配层）里，直接持 6 个仓储、绕过 service 层直读 5 张业务表，又反向调用
  `service/review` 的 13 个导出函数——「谁编排评审」于是有两个答案。现下沉为
  `internal/service/review` 的 `Pipeline`（端口 `review.PipelineRunner`），
  **eino 已完全不 import 仓储包**。
- **评审领域类型迁到 `internal/domain/review`**：它本就是纯领域叶子包，却寄居
  在 `service/` 路径下，让 infra 层反向依赖 service。package 名保持 `domain`
  不变（Go 的包名来自 package 子句而非路径），1133 处 `domain.X` 引用一行
  都不用改。
- **进度词汇下沉 `internal/domain/progress`**：阶段名与上报端口是领域词汇，
  tracker / manager / websocket 桥才是机制。OCR 因此不再依赖任何
  `internal/service/*`。
- **仓储构造器搬进实现包**：接口包原先 import 实现包并 new 出 18 个实现，
  导致所有间接依赖仓储接口的包传递依赖上整个 GORM 栈。容器**类型**留在接口包
  （消费方不必直连实现包），**构造器**搬到 `repository/postgres`。
- **窄接口由消费方定义**：进度与 Agent 名册各用一个只含自有类型的小接口，
  实现方（agent / memory）无需 import 声明方——Go 的接口是结构化的。

### 库接入

- `oekit/pkg/cache`（Cache-Aside + 空值防穿透 + StaleIfError + SingleFlight
  并发回源合并）替换两处手写缓存；`oekit/concurrency/retry` 替换手写 HTTP
  重试（删掉整个 `internal/httpx` 包）；`oekit/pkg/stringx` 收编三处字符串
  工具；依赖地板抬到各家族最新 tag（oekit/oagentkit 共 12 个模块）。
- `agent-harness/toolfail` 的 `NeedsOperator`（凭证失效这类「机器无能为力」
  的失败）此前只落一行日志——现在接到通知渠道，并给出可执行提示。
- `agent-harness/statemachine` 的 failed 终态此前是**死代码**（只有
  completePhase 调它且只用 succeeded）——失败阶段永远停在 running，现已可达。

### 修复

- **月度成本预算检查从不触发**：单价键是 `provider|model`，而月度用量只按
  model 聚合，provider 为空时永远匹配不上 → 累计成本恒为 0，**block 模式
  也从来没拦过任何评审**。改为 provider 未知时按 model 兜底（多候选取最贵）。
- **OCR 子进程继承宿主凭据**：DATABASE_URL / REVIEW_TOKEN / MCP_TOKEN /
  ARGUS_BOT_TOKEN 落进了会在工作区跑 git 与 MCP server 的子进程；OCR 已显式
  拿到凭证时，环境里冗余的 provider 凭证也一并摘掉。
- **中文截断腰斩**：LLM 降级原因按字节切会截断多字节字符，产出非法 UTF-8。
- **记忆召回无超时上限**：手写配置丢掉底座默认的 `RecallTimeout=2s`，而召回在
  评审主链上——PG 一挂评审就无限等待。
- **阶段名第三份副本**：新增阶段时 OCR 侧漏改，该阶段进度被静默误报成
  analysis。
- **goroutine panic 会杀进程**：两处裸 `go` 启动改为 `async.GoSafeLabeled`；
  心跳的 stop 现在等协程真正退出（此前调用方无法依赖「stop 后不再 touch」）。
- **CI 稳定性**：架构门禁拆独立 job、限制编译并行度、关闭 `go test` 内建
  vet（vet 已由独立步骤覆盖）、构建临时目录移出 `/tmp`、格式检查步骤改为直接
  报出违规文件名。

## [0.1.0] - 2026-10-21

首个公开版本（Apache-2.0）。

### 功能

- **多平台接入**：GitHub、GitLab、Gitea、GitCode、腾讯云 Code，另支持 Gerrit。
- **AI 评审**：以 [Open Code Review](https://github.com/alibaba/open-code-review)
  为评审引擎，支持多智能体并行评审、结果聚合与讨论。
- **实时进度**：基于 WebSocket 的评审进度推送。
- **质量门禁**：按严重度阈值判定 pass/fail，并把结论写成 commit status，
  可直接作为 PR 的必需检查项。
- **行内评论**：评审结论回写为 PR/MR 行内评论。
- **评审地图**：基于 Mermaid 的代码架构图。
- **Web 控制台**：Vue 3 + Element Plus 单页应用，涵盖评审记录、项目策略、
  平台与模型设置、通知与成本看板。
- **会话管理**：多轮评审会话与历史留存。
- **意见生命周期**：跨评审稳定指纹识别复现问题，误报抑制避免重复上报。
- **通知**：站内通知中心 + 外部 webhook（飞书 / 企业微信 / 钉钉 / 通用）。
- **成本管理**：按模型价目表估算 LLM 成本，支持月度预算与超额处置策略。
- **可观测性**：Prometheus 指标（`/metrics`）与随仓库提供的 Grafana 看板。
- **鉴权与审计**：命名 API token（SHA256 存储）+ 写操作审计日志，
  兼容单 token 模式。
- **可靠性**：基于 PostgreSQL `SKIP LOCKED` 的持久化评审队列、重试上限与死信
  处理、失败可重试性分类。
- **安全**：补丁路径穿越防护、敏感文件护栏（CI / 构建 / hooks）、受保护分支的
  自动修复推送限制。
- **周报**：项目维度的 Markdown 评审汇总。
- **长期记忆**：基于 `agent-memory` 内核的跨会话记忆，可选启用。
- **MCP 端点**：独立进程暴露 MCP 服务，供 LLM 客户端接入。

### 变更

- 模块路径由内网域名改为 `github.com/yi-nology/code-review-service`。
- 依赖 `go-git-platform` 升级至 v0.95.0：新增 `SkipValidationSecret` 哨兵，
  为「宿主自行校验签名、SDK 只做 payload 解析」提供显式入口。
- 修正 webhook 解析在 SDK v0.77.0 空 secret 语义变更后的失效问题。

[0.2.0]: https://github.com/yi-nology/code-review-service/releases/tag/v0.2.0
[0.1.0]: https://github.com/yi-nology/code-review-service/releases/tag/v0.1.0
