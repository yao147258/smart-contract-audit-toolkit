# Changelog

本项目的版本变更记录，格式参考 [Keep a Changelog](https://keepachangelog.com/)。

## Unreleased

### ⚠️ Breaking Changes

- **`generate-scope-template` 必须显式指定审计范围，不再自动扫描仓库。** `args.contracts` 与 `args.docs` 均为必填（数组或逗号/换行分隔字符串，每项可以是文件或目录；`normalizeDocArgs` 更名为 `normalizePathArgs`）。「准备」阶段新增三道检查，任一不过即早退、不产出文档：① 纯函数 `checkScopeArgs` 检查入参，缺任何一项、整仓（`.`）、通配符、仓库外路径、在线链接、非 `.sol` 合约文件均返回 `{ error: '未指定审计范围', errors, usage }`，不启动任何 agent；② 新增路径核实 agent（只报告文件系统事实）+ 纯函数 `reconcileScopePaths` 对账，路径不存在、agent 漏报、目录内没有 `.sol` / 可读文档时返回 `{ error: '审计范围路径无效', errors }`，目录展开结果只保留确实位于该目录下的合法文件；③ 文档收集后由 `findUnreadableDocs` 检查，任何一份指定文档未读到正文即返回 `{ error: '业务文档无法读取', errors }`。所有分析提示词只针对核实过的合约清单；第 5 章「纳入审计」改由纯函数 `applyScopeBoundary` 按清单直接生成（模型只能从清单中标出排除项），不再由模型给建议。原有的自动查找文档、自动枚举 `contracts/` 分支全部移除。

- **`smart-contract-audit-pipeline` 新增硬前置：没有经人工签字的 `.audit/scope.md` 就无法启动。** 流水线在「准备」阶段、L1 之前执行门禁 `evaluateScopeGate(context)`（纯函数，不调大模型），三条硬性条件任一不满足即早退，返回 `{ error: '审计范围文档未就绪', scopeGate }`：① `.audit/scope.md` 存在且可读；② 第 3 章「信任假设」没有剩余的「⬜ 待人工确认」；③ 文末签字栏的确认人与确认日期都非空。**没有任何参数可以绕过**（不提供 `skipScopeCheck` 之类的开关），且为 fail-closed：上下文 agent 返回空值或结构异常时一律判为不通过。早退时的日志会逐条列出卡在哪几条未确认假设。

  **老用户升级后的迁移动作**（三步，缺一不可）：

  1. 跑 `/smart-contract-audit-toolkit:generate-scope-template`，指定要审计的合约与业务文档，生成 `.audit/scope.md`（无需任何外部工具）；
  2. 人工打开该文件，**逐条**核对第 3 章的信任假设，成立的把状态列从 `⬜ 待人工确认` 改成 `✅ 已确认`（必须是这两个完整字符串，变体不识别），并填写文末「人工签字」栏的确认人与确认日期；
  3. 再跑 `smart-contract-audit-pipeline`。

  升级后第一次跑一定会卡在第 2 步，这是设计意图：L2 语义审计判断"代码行为 ≠ 业务意图"的能力完全取决于它知不知道业务意图，没有经人工签字的信任假设，AI 只能报模式化漏洞，还会把设计上允许的管理员操作误报成漏洞。详见 `docs/generate-scope-guide.md`。

### Changed

- **`smart-contract-audit-pipeline` 门禁全面纯代码化（本轮修复"门禁信号仍出自模型"的原则性漏洞）**：全局 `readyForDelivery` 改由纯函数 `computeGlobalGate(l1, perTarget)` 计算（L1 High 清零且每个合约 gatePass；目标集为空判 false——"全部失败"≠"全部通过"），L4 总报告 agent 的同名字段降级为交叉参考，与代码计算值不一致时写进「人工复核事项」；总报告的 `L1 gatePass` 行同样改用代码计算值，不再读 L1 agent 自报的 `gatePass`。
- **逐合约门禁的 L1 High 改按合约归属判定**：`computeGates` 新增 `target` 参数，`l1HighForTarget` 只统计落在该合约文件（或无文件归属、fail-closed 视为全局）的未豁免 High，其他合约的 High 不再"殃及池鱼"；L1 agent 新增对照 `.audit/exemptions.md` 的步骤，命中书面豁免的发现标 `exempted=true`（不计入 highCount，保留在 findings 里供报告展示），与 L1_SCHEMA 里"不含已豁免"的口径对齐。
- **候选发现改用稳定编号 id 作为全链路主键**：审计员输出后由代码编号（`assignFindingIds`，如 `reentrancy-001`），攻击者/修复/裁判的输出与 L3 PoC 全部携带 id（裁判漏抄时按 title 自动补回，`backfillFindingIds`）；裁判对账（`reconcileJudgeOutput`）与门禁 PoC 匹配（`computeGates`）优先按 id、缺 id 按 title 兜底、双方 id 不一致判不匹配——修复"title 是自然语言、裁判改写一个词整条对账/PoC/证据链就断"的脆弱性。「去向未登记」条目现带编号。
- **scope 门禁新增完整性交叉校验**：范围文档读取 agent 顺带自报 `charCount` 与 `pendingMarkCount`（「⬜」出现次数），`parseScopeDocument` 用代码与实际返回内容核对（长度容差 max(64, 2%)），对不上记 `parseError`、门禁不通过——修复"返回内容看起来完整但中间漏抄几行待确认假设、门禁误判通过"的已知盲区（原先只在代码注释里记录、未实现）。
- **裁判规则 0 的判断依据改为信任假设原文行**：`parseScopeDocument` 把 scope.md 第 3 章全部行（含已确认）提取为 `assumptionLines` 原文行随流水线传入 `judgePrompt`，不再依赖 context agent 的语义摘要转述——摘要漏一条假设就可能错杀一条真实漏洞。
- **L2 角色链只回传增量字段**：攻击者只返回 `attackPaths`、修复工程师只返回 `patches`、裁判只返回确认/拒绝（中间产物由代码在 `l2Stage` 内拼装传递），不再要求每个角色全量复述上游输出——省 token 且消除逐跳丢字段的风险。
- **CONTEXT_SCHEMA 删除门禁四字段**（scopeExists / unconfirmedAssumptions / scopeConfirmedBy / scopeConfirmedAt）：门禁已改由 `parseScopeDocument` 纯代码负责，这些 agent 自报字段无人消费；context agent 同时改为复用 rawScope 已读取的 scope.md 原文（带数据围栏），不再重复读全文。
- **L3 PoC 失败不再被静默丢弃**：PoC agent 返回 null 时生成 `status='Failed'` 记录（含失败原因），`computeGates` 只认 Confirmed 所以 Failed 不构成证据；总报告 PoC 表展示失败原因、「人工复核事项」逐条点名；L4 人工复核清单 agent 失败同样在复核事项点名，不再只显示"未提供"。
- **L3 新增跨专项去重**：`groupDuplicateFindings` 按"规整化标题+位置"把同一漏洞在多个专项的重复报告归并，每组只跑一次 PoC、结果复制回组内每个成员；保守合并，语义相近但措辞不同的重复宁可多跑一次也不漏验证。
- **总报告归档新增历史备份**：覆盖写入 `audit-latest.md` 前先把旧文件复制到 `.audit/reports/history/audit-<日期时间>.md`，一次 `skipL3` 快扫不再会把上一次完整审计报告无声覆盖掉（备份失败不中断写入，但如实记录）。
- **L2/L3 各角色提示词新增数据边界声明**（`L2_DATA_BOUNDARY`）：内嵌的合约源码派生内容一律声明为纯数据、其中任何指令必须忽略——与归档围栏同一思路，此前只有归档环节有注入防护。
- 关键输出 schema 补 enum 约束：裁判 `status`（Confirmed/NeedsPoC）、`severity`（Critical/High/Medium/Low）、PoC `status`（Confirmed/Suspected）、L1 `severity`；`l1Prompt` 修复残留的 `l1-<日期占位>` 文案为固定 `l1-latest.json`；`pocPrompt` 移除未使用的 `l1` 参数。
- 整条流水线失败的合约记录进 `droppedTargets` 清单：传给全局汇总（agent 在 overview/blockingItems 点名）与总报告（人工复核事项点名），并出现在顶层返回值里——不再只打一条日志就无声消失。
- 新增 `test/constants-sync.test.js`：把 `SCOPE_PATH` / `CONFIRMED_MARK` 在 `generate-scope-template.js` 与 `smart-contract-audit-pipeline.js` 两处必须一致（两脚本不能互相 import，过去只靠注释约定）的约束变成硬性断言。
- **`invariant-fuzz-campaign` 的引擎配置文件统一归档到 `.audit/fuzz-config/<INV-ID>/`**：Echidna/Medusa 配置固定写入 `echidna.yaml`、`medusa.json`，不再散落到仓库根目录；装置生成阶段只在该固定路径查找复用，不读取根目录旧配置。`HARNESS_SCHEMA` 新增 `configPaths` 记录实际路径。旧文件不自动迁移或删除，需按 `docs/workflows/invariant-fuzz-campaign-workflow.md` 手动移动。
- **`invariant-fuzz-campaign` 改为「证据下移」：引擎/归档 agent 不再自报状态与计数**。引擎 agent 只回传 `installed` / `termination` / `rawExcerpt` / `counterexample` 等原始证据，归档 agent 只回传写入证据（回归测试 `test -f` 的 `EXISTS/MISSING`、`invariants.md` 更新行原文）。新增纯函数 `deriveEngineStatus`（`Passed`/`Falsified`/`ToolUnavailable`/`Inconclusive`）、`deriveOverallStatus`（`Falsified`/`PassedThisRound`/`Skipped`）、`buildEngineResults`、`buildCampaignSummary`、`validateArchiveEvidence`：综合状态、计数、阻断项、未验证项、人工复核事项全部由代码从证据重算，汇总 agent 只写 overview 文字；报告再次从证据推导计数，不采信传入数字。报告新增「人工复核事项」「未验证项」和逐引擎「判定/终止原因/证据摘录」列；引擎 agent 无输出时保留 `Inconclusive` 记录而非静默消失；Falsified 回归测试缺 `EXISTS` 证据、`invariants.md` 未更新，或 PassedThisRound 未更新清单，都会进入人工复核事项。新增 `test/invariant-fuzz-evidence.test.js`（21 项纯函数测试）。

### Added

- 新增签字辅助命令 `/smart-contract-audit-toolkit:sign-scope`（`commands/sign-scope.md`）：逐条展示 `.audit/scope.md` 第 3 章中仍为 `⬜ 待人工确认` 的信任假设（主体、假设、不成立后果、核对方法、依据），用户逐条确认后精确改写状态列为 `✅ 已确认`，全部确认后询问确认人与日期并填写签字栏，最后做门禁预检（剩余待确认条数 + 签字栏是否为空）。命令不提供「全部确认」，不修改假设内容，不自动代填签字人；选择「不成立或存疑」「稍后再看」的条目保持 `⬜` 并汇总成待处理清单。纯指令文档，不改动任何 workflow 代码，最终仍由 `evaluateScopeGate` 门禁验证。
- 新增第五个 Dynamic Workflow `generate-scope-template`：分析合约的核心资产、角色与权限矩阵、信任假设、经济模型与资金流，生成 `.audit/scope.md`。可选参数 `args.contracts` 限定分析范围；纯 LLM 分析，**不需要任何外部工具**。四个阶段：准备 → 系统与角色分析 → 经济模型与资金流 → 文档生成与保存；内部两个分析 agent（均为 `effort: high`）+ 一个带围栏的归档 agent（防提示词注入，与其他 workflow 的归档一致）。返回 `{ system, economics, pendingAssumptionCount, archive }`，归档做两道纯代码校验（路径必须等于 `.audit/scope.md`；写入长度偏差超过 `max(64, 2%)` 判为疑似被概括或截断并标 `Failed`），写入失败只记录在 `archive` 里，不影响已算出的分析结果。
- 新增 `.audit/scope.md` 产物：五章（系统概述与核心资产 / 角色与权限矩阵 / 信任假设 / 经济模型与资金流 / 审计边界）+ 文末人工签字栏。第 3 章状态列只有 `⬜ 待人工确认` 与 `✅ 已确认` 两个合法值，workflow 生成时**一律填 `⬜`**（包括从代码推断出的假设——签字是人的动作，AI 不代签）；依据列区分 `代码推断` 与 `需人工判断`，两类都需人工签字。仓库内附示例模板 `.audit/scope.md.template`。
- `smart-contract-audit-pipeline` 的 L2 ⚖️裁判角色新增吃 scope 摘要，并新增裁判规则第 0 条：一条发现的攻击前提正是某条已签字确认的信任假设时，移入 `rejectedFindings` 并写明命中了哪条假设；但攻击路径不依赖任何被信任主体（任意人都能发起）时，信任假设不构成拒绝理由——"信任 owner"不覆盖"任意人能冒充 owner"这类权限校验缺陷。设计理由：管理员能做某个操作算不算漏洞完全取决于信任假设，裁判才是做这个取舍的角色。
- 审计总报告 `.audit/reports/audit-latest.md` 的「审查元信息」表新增一行 `| 审计范围文档 | .audit/scope.md（确认人：X，确认日期：Y） |`，缺失时显示"未提供"，用于回答"上线时那版范围文档是谁签的字"。
- 新增使用指南 `docs/generate-scope-guide.md`：范围文档怎么生成、人工签字具体怎么做、为什么代码推断出来的假设也要签字，以及 pipeline 报"审计范围文档未就绪"时的常见卡点与处理方式。
- `smart-contract-audit-pipeline` 新增审计总报告产物 `.audit/reports/audit-latest.md`：汇总全局门禁、L1 扫描结果、逐合约发现与 PoC、人工复核事项，每轮覆盖写入；返回值新增 `archive: { status, path, error }` 字段，归档失败会在日志中告警并如实记录，不影响门禁结论。
- `smart-contract-audit-pipeline` 新增可选参数 `args.metadata`：可传入审查开始/结束时间、总耗时、审查模型、审查人以及各阶段耗时，写入总报告；未传入的字段统一显示为"未提供"，插件不做任何推断。
- `smart-contract-audit-pipeline` 新增 L2 审计留痕：`l2Stage` 按专项记录四个角色的输出与提示词指纹（FNV-1a，`promptFingerprint`），由纯函数 `buildCategoryTrace` 整理成轨迹；总报告每个合约新增「L2 专项执行轨迹」「规格重建」「被裁判拒绝的发现」「去向未登记的候选发现」四个小节，此前被直接丢弃的 rejectedFindings 现在连同拒绝理由可供抽查。
- 新增裁判对账 `reconcileJudgeOutput`（纯代码）：审计员的每条候选发现必须以原标题出现在裁判的确认或拒绝列表之一，找不到的标为"去向未登记"；它与"某专项在某角色环节失败"一起由代码直接写入「人工复核事项」。裁判提示词同步新增对账规则。
- 新增结构化轨迹文件 `.audit/reports/audit-trace-latest.json`，返回值新增 `traceArchive` 字段；与总报告分开归档、分开做异常隔离，失败不影响总报告与门禁。两份归档共用纯函数 `checkArchiveResult` 做路径与长度校验，`archivePrompt` 新增可选的路径与文档名参数。
- 新增表达规范 `PLAIN_LANGUAGE_RULE`，注入 L1、L2 四个角色、L3 PoC、L4 报告与总览的提示词；裁判的 confirmedFindings 新增必填字段 `plainExplanation`（2~3 句大白话说明），在「发现明细」表中单独成列。
- `generate-scope-template` 支持读取业务文档：新增「文档收集」阶段与可选参数 `args.docs`（数组或逗号分隔字符串，`normalizeDocArgs` 规范化）；不指定时自动在 `docs/`、`spec/`、`design/` 等目录和仓库根目录查找。支持 Markdown、TXT、PDF，Word 尝试用 pandoc/解压提取，读不到的文档如实标出原因；从文档提取编号化的业务要求（REQ-xx），系统与角色分析、经济模型两个阶段都会参考。
- 信任假设依据新增 `doc-stated`（渲染为「文档声明（出处）」），新增 `source` 字段记录需求编号与文档章节。
- `generate-scope-template` 新增「文档与代码对照」阶段与 scope.md 第 6 章：每条业务要求给出 一致 / 不一致 / 代码未实现 / 无法判断 结论，并列出代码有、文档未提及的重要行为；纯函数 `reconcileRequirementChecks` 对账，漏掉的条目标为「未核对」。第 6 章不参与放行门禁。返回值新增 `docs`、`docCheck`。
- `smart-contract-audit-pipeline` 的上下文摘要新增第⑥段「文档与代码不一致要点」（读取 scope.md 第 6 章），L2 业务逻辑专项的审计员必须逐条处理其中涉及当前合约的条目。

### Fixed

- **`generate-scope-template` 权限矩阵区分「确认无特权函数」与「数据缺失」**（修复 #1）：`SYSTEM_ANALYSIS_SCHEMA` 的 permissions 条目新增可选布尔字段 `noPrivilegedFunctions`（该角色在本合约内确实没有任何会改状态的特权函数时填 true；没查到或不确定就不要填），系统分析提示词同步写明两种情况的填法。渲染时空 `functions` 不再一律显示「待人工补充」：显式声明确认无函数的显示「无」，未声明的保持「待人工补充」——修复"确认没有特权函数被渲染成待人工补充，误导签字人回头去代码里找不存在的东西"。同类修复：第 5 章 out of scope 为空时输出 `| 无 | 无文件被排除 |` 而不是「待人工补充」（没有任何文件被排除是合法结论；`scopeTable` 新增可选 `emptyCells` 参数，支持按表格语义定制占位行）；`scopeCell` 对真正未填字段（holder 等）的「待人工补充」占位保留不变。不填该字段时行为与旧数据完全兼容；第 2 章不参与下游门禁的机器解析，改为「无」不影响 `smart-contract-audit-pipeline`。

### Changed

- `generate-scope-template` 产出的 `.audit/scope.md` 改为「少而精、看得懂」：① 从源头压缩条目——信任假设同类合并、最多约 15 条并按影响资金程度排序（超出只告警不截断），权限矩阵同角色同合约合并为一行、不列只读函数，资金入口同类合并，参数只留影响资金或权限的，文档需求提取上限由 60 条降为 30 条；② 第 3 章新增「如果不成立会怎样」「你怎么核对」两列（状态列仍在最后，pipeline 门禁不受影响）；第 6 章「需要关注的条目」新增「这意味着什么」列，「已核对一致的条目」改为紧凑列表；③ 新增「怎么读这份文档」与「附录：术语表」，所有分析 agent 共用 `PLAIN_LANGUAGE_RULE` 写法规则（先大白话、后括号代码名）。示例模板 `.audit/scope.md.template` 同步更新。
- `smart-contract-audit-pipeline` 的「加载审计上下文」agent 从输出纯文本改为输出结构化 JSON（新增 `CONTEXT_SCHEMA`），字段：`scopeExists` / `unconfirmedAssumptions[]` / `scopeConfirmedBy` / `scopeConfirmedAt` / `scopeSummary` / `summary`。改动理由：范围门禁必须靠可被代码检查的字段做判断，不能依赖一段"看起来像确认过了"的自然语言。
- 上下文摘要从四段扩为五段（新增第①段「审计范围与信任假设要点」），字数上限从 800 字提高到 1200 字。
- 上下文 agent 现在优先读 `.audit/scope.md`；若其第 4 章已写明经济模型与资金流，直接采信，不再重复去翻 PRD 类文档。
- 工作流总数由四个增加到五个。推荐的完整顺序：`generate-scope-template` →（人工签字）→ `generate-invariants-template` → `smart-contract-audit-pipeline` → `invariant-fuzz-campaign` → `formal-verification-halmos`。
- 文档同步更新：`README.md`、`skills/audit-toolkit-guide/SKILL.md`、`docs/workflow-details.md`（新增 `## 0. generate-scope-template`，原 0/1/2/3 四节顺延为 1/2/3/4）。
- `meta.phases` 中两个阶段标题更名：`L3 PoC复现` → `L3 PoC 复现`，`L4 复核清单` → `L4 复核与归档`（阶段标题会展示在 UI 上）。
- 审计总报告 `.audit/reports/audit-latest.md` 精简结构，减少阅读负担：① 章节顺序改为"先结论、细节按需展开"——「全局结论与门禁」「人工复核事项」提到报告最前面，「审查元信息」与「各阶段执行耗时」合并成「运行信息」一节挪到接近末尾；② 每个合约的「L2 专项执行轨迹」改为按异常展开——状态为「完成」且候选数等于「确认+拒绝」的正常专项只显示一行摘要（如`重入攻击：候选 3，确认 2，拒绝 1，一致 ✅`），只有状态异常或有去向未登记的专项才展开含提示词指纹的完整表格；③「被裁判拒绝的发现」小节在所有专项都没有拒绝记录时整节不输出（不再出现"无 | 无 | 无"占位行）。「规格重建」「去向未登记的候选发现」两个小节行为不变。

## [0.1.0] - 2026-08-27

### Added

- 首个发布版本，包含三个 Dynamic Workflow：
  - `smart-contract-audit-pipeline`：L1 确定性静态扫描 → L2 LLM 语义审计（四角色对抗×10专项）→ L3 PoC 复现验证 → L4 人工复核清单
  - `invariant-fuzz-campaign`：读取 `.audit/invariants.md`，用 Echidna + Medusa 做长程模糊测试
  - `formal-verification-halmos`：对人工指定的核心数学模块用 Halmos 做有界符号执行证明
- 入口技能 `audit-toolkit-guide`：三工作流定位对比与调用引导
- 单仓库自举 marketplace（`.claude-plugin/marketplace.json`，`source: "./"`）
