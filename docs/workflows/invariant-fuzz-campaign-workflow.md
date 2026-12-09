# invariant-fuzz-campaign 工作流详解

## 一句话说明

照着 `.audit/invariants.md` 里的每条不变量，在**真实合约**上搭一套测试装置，然后让 Echidna 和 Medusa 两个模糊测试引擎用随机调用序列反复冲击它，看能不能把这条"系统必须一直成立的规矩"打破。打破了 → 拿到可复现的反例，自动生成回归测试；没打破 → 只说明**本轮没找到**，不等于规矩永远成立。引擎 agent 只负责执行并采集原始证据，`Passed`/`Falsified` 等结论由代码根据证据推导。

它和审计流水线是**两条独立的线**：流水线的 L3 只对 L2 已经怀疑的具体发现做 PoC 复现；本工作流不看 L2 的任何结论，直接对系统性质做无边界随机攻击，专门找"多笔调用组合起来才会暴露"的状态不一致。

- **要多久**：默认参数下每条不变量约 15 分钟起（两个引擎各 3 轮、每轮约 5 分钟，并行跑），总量随不变量条数线性增长；发现反例会提前结束，可能更短
- **要装工具吗**：要——Echidna 或 Medusa **至少一个**；缺失时脚本会尝试自动安装，装不上会如实报 `ToolUnavailable`，不伪造结果
- **要你提供什么**：一份已经人工审核过的 `.audit/invariants.md`；可选指定只跑哪几条、用哪个引擎、跑几轮

---

## 整体流程图

```
第1步 准备
  读取 .audit/invariants.md
  ├─ 文件不存在 / 表格为空 → ❌ 结束（返回"无可执行的不变量"）
  ├─ 状态为"跳过" / "不适用" / "N/A" 的行 → 排除，不参与本轮
  └─ 指定了 invariantIds → 再按编号过滤
        └─ 过滤后一条不剩 → ❌ 结束
        ↓
第2步 装置生成（逐条）
  为每条不变量准备 Echidna/Medusa 装置
  ├─ 先在 test/invariant/、test/echidna/ 找现成装置 → 有就复用
  ├─ 没有就新建 test/invariant/INV-xx.sol：
  │    · 部署真实目标合约（被测核心合约必须是真实源码）
  │    · 写 echidna_<属性名>() public view returns (bool)
  │    · 禁止 override 目标合约任何方法，只能走真实 public/external 接口
  │    · 引擎配置固定写到 .audit/fuzz-config/INV-xx/
  │    · corpus 目录指到 .audit/fuzz-corpus/INV-xx/
  └─ 部署依赖太复杂、无法在不臆造业务假设的前提下搭出来
       → ready=false，写清卡在哪，交人工补 fixture
        ↓
第3步 Fuzz 长跑（每条 × 每个引擎）
  Echidna 和 Medusa 并行跑
  ├─ 引擎 agent 只负责执行并回传证据：
  │    installed / termination / rawExcerpt / counterexample / roundsRun / totalCallsRun
  ├─ 代码用 deriveEngineStatus 判定引擎状态：
  │    Passed / Falsified / ToolUnavailable / Inconclusive
  │    （原始输出与终止原因对不上 → 降级 Inconclusive，不当通过）
  ├─ 每个引擎最多 N 轮，每轮约 M 分钟，corpus 跨轮累积
  └─ 一旦某轮发现反例 → 立即停止剩余轮次，记录完整调用序列
        ↓
第4步 结果归档（逐条）
  代码先推导综合状态 Falsified / PassedThisRound / Skipped
  ├─ Falsified → 反例转成回归测试；代码核对 test -f 的 EXISTS 证据 + invariants.md 行是否写 FAILED
  ├─ PassedThisRound → 状态写"Fuzz通过本轮（…非数学证明）"；代码核对更新行原文
  └─ Skipped → 不改 invariants.md；代码直接生成未验证原因（不再调归档 agent）
        ↓
第5步 生成总报告
  计数/阻断项/未验证项/人工复核事项全部由代码从证据重算
  ├─ 汇总 agent 只写一段 overview 文字
  ├─ 报告写入 .audit/reports/invariant-fuzz-latest.md（每次运行覆盖）
  ├─ 核对归档路径 + 写入长度（防写错位置、防被概括截断）
  └─ 归档失败 → 如实报错，不影响已算出的结果
        ↓
👤 你人工复核：处理 Falsified、评估 Skipped、决定能否放行
```

---

## 各步骤要点

| 步骤 | 干什么 | 会拦住你的情况 | 你需要做的 |
|------|--------|----------------|-----------|
| **1️⃣ 准备** | 读清单、按状态和编号过滤 | 清单不存在/为空、过滤后无可跑条目 → 结束 | 先保证清单存在且已人工审核 |
| **2️⃣ 装置生成** | 找或写 Echidna/Medusa 装置 | 部署依赖不清 → `ready=false`，跳过该条 fuzz | 后续人工补 fixture |
| **3️⃣ Fuzz 长跑** | 双引擎随机调用序列轰击；agent 只交证据，代码判状态 | 工具装不上 → `ToolUnavailable`；证据对不上 → `Inconclusive`；找反例即停 | 看是否需要装工具 |
| **4️⃣ 结果归档** | 代码判三态；agent 写回归测试/清单并交写入证据 | 回归测试缺 `EXISTS`、清单未更新 → 进人工复核事项 | 复核时先看「人工复核事项」 |
| **5️⃣ 总报告** | 汇总写入 `-latest.md` | 路径/长度校验失败 → 报归档失败 | 重跑一次或手工补记录 |
| **👤 人工复核** | 处理阻断项、未验证项 | —— 报告不是最终结论 | 见下文 |

---

## 如何使用命令

### 使用前提

| 条件 | 说明 |
|------|------|
| 目标仓库是 Hardhat 项目 | 有 `contracts/`、`test/` 目录结构 |
| `.audit/invariants.md` 已存在 | 先用 `/smart-contract-audit-toolkit:generate-invariants-template` 生成，并**人工过一遍** |
| Echidna 或 Medusa 至少装一个 | 两个都缺也能跑，但所有条目会变成 `Skipped`，等于没验证 |
| 建议先跑完审计流水线 | 不是硬性要求；流水线的 L2 发现可以帮助你判断哪些不变量更值得跑 |
| 已经确认不变量描述准确 | 装置是照描述搭的，描述含糊会搭错方向 |

> 注意：`invariants.md` 是**人工把关的前置**，不是签字门禁。清单不存在时工作流会直接结束并提示，不会自动帮你生成。

### 基本用法

**用法 1：跑清单里全部未跳过的条目**

```
/smart-contract-audit-toolkit:invariant-fuzz-campaign
```

默认引擎 Echidna + Medusa，每个引擎 3 轮，每轮约 5 分钟。

**用法 2：只跑指定条目（逗号分隔）**

```
/smart-contract-audit-toolkit:invariant-fuzz-campaign 只跑 INV-01 和 INV-03
```

适合只改动了某个核心状态机、或其他条目的装置还没准备好时。

**用法 3：只用某个引擎**

```
/smart-contract-audit-toolkit:invariant-fuzz-campaign 只跑 INV-01，只用 echidna
```

**用法 4：调整轮数与每轮时长**

```
/smart-contract-audit-toolkit:invariant-fuzz-campaign 每个引擎跑 5 轮，每轮 8 分钟
```

自然语言描述即可，Claude 会解析成下面这些参数。

### 可调整参数

| 参数 | 含义 | 默认值 | 说明 |
|------|------|--------|------|
| `invariantIds` | 只跑哪些编号 | 全部未跳过条目 | 如 `['INV-01', 'INV-03']` |
| `engines` | 用哪些引擎 | `['echidna', 'medusa']` | 过滤后为空会回退默认，不会静默变成零引擎 |
| `roundsPerEngine` | 每个引擎跑几轮 | `3` | 轮与轮之间复用 corpus，覆盖率累积 |
| `minutesPerRound` | 每轮时间预算（分钟） | `5` | 单条 Bash 命令超时上限 10 分钟，别设太大 |

### 哪些情况会提前结束

| 情况 | 结果 |
|------|------|
| `.audit/invariants.md` 不存在或读不出条目 | 返回 `{ error: '无可执行的不变量' }` |
| 所有条目状态都是跳过/不适用/N/A | 同上 |
| 指定的 `invariantIds` 一条都匹配不上 | 同上 |
| 某条装置搭不出来 | 该条记 `Skipped`，其余照跑 |
| 某个引擎装不上 | 该引擎记 `ToolUnavailable`，另一个引擎照跑 |
| 某条在流水线中间阶段失败 | 日志告警；不出现在「逐不变量结果」，但会在「人工复核事项」里点名，需重跑或人工核查 |

---

## 它到底怎么测一条不变量

### 装置生成

对每条不变量，先用 `testEntry`（清单里的"检验方式"列）或 `INV-xx` 作线索，在 `test/invariant/`、`test/echidna/` 下找现成装置；找不到才新建 `test/invariant/INV-xx.sol`。

新建装置有四条硬规则：

1. **部署真实合约**：被测的核心合约必须来自 `contracts/` 的真实源码。可以用 `contracts/mocks/` 里的 Mock 代币等辅助部署，但不能拿 Mock 替换被测核心合约。
2. **只走真实接口**：写成 `echidna_<属性名>() public view returns (bool)`，返回这条性质此刻是否成立。装置**禁止 override / 重写**目标合约的任何方法——否则 fuzz 到的是装置自己写的代码，不是真实合约。
3. **配置统一归档**：引擎配置固定写到 `.audit/fuzz-config/INV-xx/echidna.yaml` 和 `.audit/fuzz-config/INV-xx/medusa.json`，不散落在仓库根目录。工作流只在这个固定路径查找可复用配置，不读取根目录的旧文件。
4. **corpus 独立**：语料目录指到 `.audit/fuzz-corpus/INV-xx/`，每条不变量互不干扰。

产物位置对应关系：

| 产物 | 位置 |
|------|------|
| 测试装置 | `test/invariant/INV-xx.sol` |
| 引擎配置 | `.audit/fuzz-config/INV-xx/echidna.yaml`、`medusa.json` |
| 语料 | `.audit/fuzz-corpus/INV-xx/` |
| 结果报告 | `.audit/reports/invariant-fuzz-latest.md` |

### 旧配置迁移

以前跑过、直接把 `echidna.INV-01.yaml`、`medusa.INV-01.json` 这类文件留在仓库根目录的，工作流**不会自动迁移、也不会再读取它们**。想保留旧参数，手动移到新路径：

```bash
mkdir -p .audit/fuzz-config/INV-01
mv echidna.INV-01.yaml .audit/fuzz-config/INV-01/echidna.yaml
mv medusa.INV-01.json .audit/fuzz-config/INV-01/medusa.json
```

配置文件里的 `corpusDir` 等相对路径按引擎的工作目录（仓库根）解析，移动配置文件本身一般不影响；如果配置里有指向旧位置的显式路径，移动后顺手改掉。不迁移也没关系——下次运行会在新目录重新生成一套配置。

如果部署需要一套复杂的初始化序列、又没有现成脚本可参考，装置会返回 `ready=false` 并写清卡在哪一步，**交人工补 fixture**——工作流不会为了"跑起来"臆造一套可能歪曲业务语义的部署方式。

### 长跑

- 两个引擎对同一条不变量**并行**跑；
- 每个引擎最多 `roundsPerEngine` 轮，每轮用工具自带的 `--test-limit` / `timeout` 控制时长，避免单次 Bash 调用超时被杀；
- 每轮复用同一个 corpus 目录，覆盖率和已发现的调用序列跨轮累积；
- **发现反例立刻停**：不再跑剩余轮次，把完整调用序列（合约方法名 + 参数 + 调用顺序）原样记录，不允许简化到无法复现。

### 执行与判定分离

引擎 agent 只做三件事：执行、采集证据、原样回传。它**不再自报 `Passed`/`Falsified`**，回传的是：

| 证据字段 | 含义 |
|---|---|
| `installed` | 引擎是否装好并可执行 |
| `termination` | 实际终止原因：`counterexample` / `test_limit_reached` / `compile_error` / `config_error` / `crashed` / `timeout` / `not_installed` / `unknown` |
| `rawExcerpt` | 决定性输出原文片段，原样复制，不得改写或概括 |
| `counterexample` | 反例的完整可复现调用序列（仅 `counterexample` 时必填） |

代码再用 `deriveEngineStatus` 推导引擎状态：

| 引擎状态 | 代码判定条件 |
|---|---|
| `ToolUnavailable` | `installed=false` 或 `termination=not_installed` |
| `Falsified` | `termination=counterexample`，且有完整调用序列，且 `rawExcerpt` 含失败标记 |
| `Passed` | `termination=test_limit_reached`，且 `rawExcerpt` 含正常结束/通过标记 |
| `Inconclusive` | 其它一切情况（证据缺失、标记对不上、编译/配置错误、崩溃、超时、未知） |

`Inconclusive` 是「本轮结果不可用」，不是通过；它和任何 `Passed` 并存时，人工复核事项会专门提示这条证据链不完整。某个引擎 agent 无输出时，也会保留一条 `Inconclusive` 记录，不会从结果里静默消失。

### 谁负责什么

| 环节 | 交给 AI（agent） | 由代码判断/保证 |
|---|---|---|
| 准备 | 读清单、逐行解析成结构化数据 | 按状态/编号过滤；空清单早退；参数默认值与引擎回退 |
| 装置生成 | 找或写 harness、写引擎配置、判断 `ready` | 只按 `ready` 分支决定是否跳过 fuzz |
| Fuzz 长跑 | 执行引擎、采集 `installed`/`termination`/`rawExcerpt`/`counterexample` | 推导引擎状态（`Passed`/`Falsified`/`ToolUnavailable`/`Inconclusive`）；并行调度；缺失引擎补 `Inconclusive` |
| 逐条归档 | 写回归测试、改 `invariants.md`、回传写入证据 | 推导综合状态；核对 `EXISTS`/`FAILED`/`Fuzz通过本轮`；`Skipped` 直接由代码生成 |
| 总报告 | 只写 `overview` 文字 | 计数、阻断项、未验证项、人工复核事项；报告模板；归档路径与长度校验 |

一句话：**执行和语义生成归 AI，状态判定、计数和写入核对归代码。** 只有 `Falsified` 是确定性结论；`PassedThisRound` 是抽样结果，`Skipped`/`Inconclusive` 都代表未验证。

### 引擎缺失时

先检测 `echidna --version` / `medusa --version`。缺失时尝试自动安装（Echidna 走 cyfrinup 或官方二进制，Medusa 走 `go install`），确实装不上就回传 `installed=false, termination=not_installed` 并说明原因，由代码判定为 `ToolUnavailable`。**绝不会编造 fuzz 结果。**

---

## 结果怎么看

每条不变量最终会得到一个综合状态，只有三种：

| 综合状态 | 含义 | 是阻断项吗 | 你要做什么 |
|---|---|---|---|
| **Falsified** | 至少一个引擎找到了反例，调用序列可复现 | ✅ 是，阻断级 | 修复代码 → 重新跑这条验证；回归测试已自动入库 |
| **PassedThisRound** | 至少一个引擎判定为 `Passed`，且没有任何引擎 `Falsified`（其它引擎可能 `Inconclusive`/`ToolUnavailable`，会进人工复核） | ❌ 不是 | 知道就好，但别当成"已证明安全" |
| **Skipped** | 所有引擎都不可用/未决，或装置没搭出来 | ⚠️ 不是阻断，但**未验证** | 补装工具或人工补 fixture 后重跑 |

综合状态由代码从引擎级状态推导，规则固定：任一 `Falsified` → `Falsified`；有 `Passed` 且无 `Falsified` → `PassedThisRound`；其余（含空结果、全部 `Inconclusive`/`ToolUnavailable`）→ `Skipped`。

引擎级状态另算四种，同样由代码推导，不是 agent 自报：

| 引擎状态 | 含义 |
|---|---|
| **Passed** | 跑满测试上限，原始输出含正常结束/通过标记 |
| **Falsified** | 找到反例，且有完整调用序列和含失败标记的原始输出 |
| **ToolUnavailable** | 引擎没装上或不能执行 |
| **Inconclusive** | 证据缺失/对不上、编译或配置错误、崩溃、超时等——本轮结果不可用 |

三条容易误读的边界：

- **`PassedThisRound` ≠ 数学证明**：长跑覆盖率有限，它只代表本轮随机搜索没撞上反例。
- **`Skipped` ≠ 通过**：它意味着这条性质根本没被测试，报告会专门提示"未验证，不代表安全"。
- **`Inconclusive` ≠ 通过**：它意味着引擎跑了但结果不可用；只要它和 `Passed` 并存，人工复核事项就会提示证据链不完整。

只有 `Falsified` 是确定性结论——反例本身就是硬证据，而且**只针对那一条不变量**。

---

## 跑完之后会发生什么

### 回写 `invariants.md` 的状态列

每跑完一条，工作流只改该条那一行的状态列，不动其他行：

| 结果 | 状态列写成 |
|------|-----------|
| Falsified | `FAILED - 见 <回归测试路径>` |
| PassedThisRound | `Fuzz通过本轮（<引擎> 3 轮 / N 次调用，非数学证明）` |
| Skipped | **保持原状态不变**，原因写进报告的备注 |

同时，Falsified 的反例会被转成一个可独立重跑的 Hardhat 回归测试，放在 `test/regression/` 或 `.audit/regression/`，文件名建议 `POC-INV-<id>-<关键词>.js`。这个测试是永久保留的——以后重构时它就是这条不变量的守门员。

### 总报告

正常走完流程后会**覆盖更新** `.audit/reports/invariant-fuzz-latest.md`，结构如下：

| 章节 | 内容 |
|------|------|
| 运行参数 | 本轮用了哪些引擎、每个引擎几轮、每轮几分钟 |
| 概览 | 总览文字（汇总 agent 只写这一段）+ 代码重算的总数、Falsified/PassedThisRound/Skipped 计数 |
| 人工复核事项 | 证据对不上、`Inconclusive` 引擎、归档写入证据缺失、流水线中间失败的条目 |
| 阻断项（Falsified） | 逐条列出被打破的性质和回归测试路径 |
| 未验证项（Skipped） | 逐条列出未验证条目，明确"未验证，不代表安全" |
| 逐不变量结果 | 每条一行：ID、合约、描述、综合状态（代码推导）、回归测试、备注 |
| 逐引擎明细 | 每条再按引擎展开：是否可用、判定、终止原因、轮数、调用次数、反例、原始证据摘录、corpus 目录 |
| 免责声明 | `Passed` 不是证明，`Inconclusive` 不是通过，`Skipped` 不是安全 |

报告里的计数、阻断项、未验证项、人工复核事项全部由代码从引擎证据重算，汇总 agent 只负责写 overview 文字；即使 agent 在文字里说错数字，计数表也不会跟着错。

逐条归档也做纯代码核对：

1. **Falsified**：必须有 `regressionTestPath`，且 `regressionTestEvidence` 含 `test -f` 输出的 `EXISTS`；`invariantsMdLineAfter` 必须含 `FAILED`，且 `invariantsMdUpdated=true`；
2. **PassedThisRound**：`invariantsMdUpdated=true`，且 `invariantsMdLineAfter` 含「Fuzz通过本轮」；
3. **Skipped**：不得修改 `invariants.md`。

对不上不会改写已推导的状态，而是写进「人工复核事项」，让人工确认文件是否真的存在、清单是否真的更新。

总报告归档另有两道纯代码校验：

1. **路径校验**：实际写入路径必须等于 `.audit/reports/invariant-fuzz-latest.md`，写错位置却报成功会被判 `Failed`；
2. **长度校验**：实际写入字符数与预期偏差超过 `max(64, 2%)`，判为"疑似被概括或截断"。

归档失败只记录在返回值里并打日志，不影响已经算出的 fuzz 结果。历史轮次不保留，需要对比请自己用 git 或复制归档。

---

## 一张图：它在整个审计体系中的位置

```
① generate-scope-template
      ↓
👤 人工签字 scope.md
      ↓
② generate-invariants-template
      ↓
👤 人工过一遍 invariants.md      ← 清单质量决定 fuzz 质量
      ↓
③ 审计流水线（L1 静态 → L2 语义 → L3 PoC → L4 报告）
      ↓
④ invariant-fuzz-campaign ← 本文档讲的工作流
      ↓
⑤ formal-verification-halmos（对人工指定的核心数学模块做有界证明）
```

### 和审计流水线 L3 的区别

| | 流水线 L3 | invariant-fuzz-campaign |
|---|---|---|
| 测什么 | L2 已经怀疑的具体发现 | 清单里所有未跳过的系统性质 |
| 怎么测 | 针对单个发现写 PoC | 无边界随机调用序列长跑 |
| 找什么 | 语义漏洞能否被利用 | 组合型状态不一致 |
| 结论强度 | PoC 复现即证伪 | 反例即证伪；无发现只是抽样未命中 |

两者互不替代：L3 证明"这个怀疑成立/不成立"，本工作流则可能撞出 L2 根本没怀疑过的组合问题。

---

## 人工复核环节（AI 不代替放行）

跑完不等于审完，重点看五件事：

1. **先看「人工复核事项」**：`Inconclusive` 引擎、缺失的写入证据、流水线中间失败的条目都在这里；这些条目不能算通过，先逐条确认。
2. **逐条处理 Falsified**：确认回归测试真的能独立跑出失败，再安排修复；修完必须重跑对应条目，状态从 `FAILED` 变回通过才算闭环。
3. **逐条评估 Skipped**：分清是"工具没装"还是"装置搭不出来"。工具问题补装即可；装置问题需要人工补 fixture——在这些条目被真正跑过之前，它们是未验证状态。
4. **正确理解 PassedThisRound**：报告里的通过只覆盖本轮随机搜索。关键性质想加强保证，应该加轮数/时长重跑，或交给 Halmos 做有界证明。
5. **抽查装置质量**：装置是否真的部署了真实合约、是否偷偷 override 了方法、属性函数是否忠实表达了清单描述——装置写偏了，跑得再久也没意义。

---

## 什么时候需要重新跑

| 场景 | 要不要重跑 |
|------|-----------|
| 核心状态机相关合约有较大改动 | ✅ 重跑受影响的条目 |
| 修复了某条 Falsified | ✅ 必须重跑该条，确认闭环 |
| 新增了不变量 | ✅ 跑新增条目即可 |
| 按周期做深度检查 | ✅ 建议每周一次，或 merge to main 后跑 |
| 每个 PR | ❌ 不建议，太慢，留给单测和审计流水线 |
| 日常 bug 修复、不涉及核心状态 | ❌ 不用 |

---

## 常见问题速查

| 问题 | 答案 |
|---|---|
| 提示"无可执行的不变量"？ | 先确认 `.audit/invariants.md` 存在且有状态不是跳过/不适用/N/A 的行 |
| 所有条目都 `Skipped`？ | 检查 Echidna/Medusa 是否装好、装置是否因部署依赖复杂而 `ready=false`；若引擎跑了但证据对不上，会显示为 `Inconclusive`，看「人工复核事项」 |
| 只想跑其中几条？ | 命令里写编号，或在清单里把其余条目标为"跳过" |
| `PassedThisRound` 能当安全证明吗？ | 不能，它只代表本轮没发现反例 |
| `Skipped` 算通过吗？ | 不算，是未验证，报告会专门提示 |
| AI 说某条通过了，可信吗？ | 引擎 agent 不再自报状态；代码根据原始证据推导，证据对不上会降级 `Inconclusive`。即便如此，`rawExcerpt` 仍由 agent 采集，最终以人工复核和回归测试为准 |
| 报告里的数字会和 agent 说的不一致吗？ | 不会采信 agent 的数字：计数、阻断项、未验证项全部由代码从引擎证据重算，汇总 agent 只写 overview 文字 |
| 什么是 `Inconclusive`？ | 引擎跑了但结果不可用（证据缺失/对不上、编译或配置错误、崩溃、超时等），不是通过；会进人工复核事项 |
| 反例是真的吗？ | 看回归测试能否独立复现；能复现就是硬证据，不能复现要查装置是否写偏 |
| 报告归档失败怎么办？ | 看 `archive.error` 和日志；结果本身没丢，可重跑或手工补记 |
| 部分条目没出现在「逐不变量结果」里？ | 可能是该条在流水线中间阶段失败；日志有 ⚠️ 提示，报告「人工复核事项」会点名，重跑该条即可 |
| 能替代 Halmos 形式化验证吗？ | 不能，fuzz 是抽样，Halmos 是在给定边界内的穷尽证明 |
| 工具会自动安装吗？ | 会尝试；装不上会回传 `installed=false, termination=not_installed`，由代码判定 `ToolUnavailable`，不会伪造结果 |
| 根目录残留旧的 `echidna.*.yaml` / `medusa.*.json`？ | 工作流不再读取它们；按上文「旧配置迁移」手动移到 `.audit/fuzz-config/INV-xx/`，不迁移的话下次运行会在新目录重新生成 |

---

## 相关文档

- 📐 上一步：不变量清单生成 → [generate-invariants-template-workflow.md](./generate-invariants-template-workflow.md)
- 🚪 更早的前置：审计范围与信任假设 → [generate-scope-template-workflow.md](./generate-scope-template-workflow.md)
- 📚 五个工作流全景说明：[../workflow-details.md](../workflow-details.md)
- 📖 命令与工具速查：[../../README.md](../../README.md)
- 📄 本轮结果：`.audit/reports/invariant-fuzz-latest.md`
