import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const workflowPath = fileURLToPath(new URL('../workflows/invariant-fuzz-campaign.js', import.meta.url))
const workflowSource = readFileSync(workflowPath, 'utf8')

const BEGIN_MARKER = '// ==== BEGIN INVARIANT FUZZ REPORT PURE HELPERS'
const END_MARKER = '// ==== END INVARIANT FUZZ REPORT PURE HELPERS ===='

const extractPureHelpers = () => {
  const beginIdx = workflowSource.indexOf(BEGIN_MARKER)
  const endIdx = workflowSource.indexOf(END_MARKER)
  if (beginIdx === -1 || endIdx === -1) throw new Error('哨兵注释不存在')
  const beginNewline = workflowSource.indexOf('\n', beginIdx)
  let code = workflowSource.substring(beginNewline + 1, endIdx)

  const exportNames = [...code.matchAll(/\/\*@export\*\/\s*(?:function|const)\s+(\w+)/g)].map(m => m[1])

  code += `\nreturn { ${exportNames.join(', ')} };`

  const wrapper = `'use strict';\n${code}\n`
  return new Function(wrapper)()
}

const {
  deriveEngineStatus,
  deriveOverallStatus,
  buildEngineResults,
  buildCampaignSummary,
  validateArchiveEvidence,
} = extractPureHelpers()

// 证据构造器：默认是"正常跑满测试上限、有原始输出"的通过证据
const evidence = (overrides = {}) => ({
  invariantId: 'INV-01',
  engine: 'echidna',
  installed: true,
  termination: 'test_limit_reached',
  rawExcerpt: 'echidna_solvency: passing\ntest limit reached: 50000',
  roundsRun: 3,
  totalCallsRun: 50000,
  corpusPath: '.audit/fuzz-corpus/INV-01',
  ...overrides,
})

test('工具未安装时判定 ToolUnavailable，不因其它字段被误判为通过', () => {
  const result = deriveEngineStatus(evidence({ installed: false, termination: 'not_installed' }))
  assert.equal(result.status, 'ToolUnavailable')
})

test('完整的反例证据才判定 Falsified', () => {
  const result = deriveEngineStatus(evidence({
    termination: 'counterexample',
    rawExcerpt: 'echidna_solvency: failed! 💥\nCall sequence: deposit(1); withdraw(2)',
    counterexample: 'deposit(1)\nwithdraw(2)',
  }))
  assert.equal(result.status, 'Falsified')
})

test('声称发现反例但没有可复现调用序列时降级为 Inconclusive', () => {
  const result = deriveEngineStatus(evidence({
    termination: 'counterexample',
    rawExcerpt: 'echidna_solvency: failed! 💥',
    counterexample: '',
  }))
  assert.equal(result.status, 'Inconclusive')
  assert.match(result.reason, /调用序列/)
})

test('声称发现反例但原始输出没有失败标记时降级为 Inconclusive', () => {
  const result = deriveEngineStatus(evidence({
    termination: 'counterexample',
    rawExcerpt: 'everything looks fine',
    counterexample: 'deposit(1); withdraw(2)',
  }))
  assert.equal(result.status, 'Inconclusive')
  assert.match(result.reason, /失败标记/)
})

test('跑满测试上限且有原始输出证据才判定 Passed', () => {
  const result = deriveEngineStatus(evidence())
  assert.equal(result.status, 'Passed')
})

test('声称跑满测试但没有原始输出证据时降级为 Inconclusive', () => {
  const result = deriveEngineStatus(evidence({ rawExcerpt: '' }))
  assert.equal(result.status, 'Inconclusive')
  assert.match(result.reason, /原始输出/)
})

test('编译错误不会被当成 Passed', () => {
  const result = deriveEngineStatus(evidence({
    termination: 'compile_error',
    rawExcerpt: 'Error: Compiler run failed: DeclarationError',
  }))
  assert.equal(result.status, 'Inconclusive')
})

test('超时、崩溃、配置错误、未知状态一律 Inconclusive', () => {
  for (const termination of ['config_error', 'crashed', 'timeout', 'unknown']) {
    const result = deriveEngineStatus(evidence({ termination }))
    assert.equal(result.status, 'Inconclusive', `${termination} 不应被判定为 ${result.status}`)
  }
})

test('任一引擎 Falsified 时综合状态为 Falsified', () => {
  const status = deriveOverallStatus([
    { status: 'Falsified' },
    { status: 'Passed' },
  ])
  assert.equal(status, 'Falsified')
})

test('只有 Passed + ToolUnavailable 时综合状态为 PassedThisRound', () => {
  const status = deriveOverallStatus([
    { status: 'Passed' },
    { status: 'ToolUnavailable' },
  ])
  assert.equal(status, 'PassedThisRound')
})

test('全部不可用或未决时综合状态为 Skipped，空数组同样是 Skipped', () => {
  assert.equal(deriveOverallStatus([{ status: 'ToolUnavailable' }, { status: 'Inconclusive' }]), 'Skipped')
  assert.equal(deriveOverallStatus([]), 'Skipped')
})

test('引擎身份以调度方为准，agent 回传的 engine 字段不能把结果标错引擎', () => {
  const results = buildEngineResults(
    ['echidna'],
    [evidence({ engine: 'medusa' })]
  )

  assert.equal(results[0].engine, 'echidna')
})

test('引擎 agent 无输出时生成 Inconclusive 证据，而不是从结果里消失', () => {
  const results = buildEngineResults(
    ['echidna', 'medusa'],
    [evidence({ engine: 'echidna' }), null]
  )

  assert.equal(results.length, 2)
  assert.equal(results[0].status, 'Passed')
  assert.equal(results[1].engine, 'medusa')
  assert.equal(results[1].status, 'Inconclusive')
  assert.match(results[1].statusReason, /无输出/)
})

test('汇总计数只认代码推导出的综合状态，忽略 agent 自报值', () => {
  const summary = buildCampaignSummary([
    {
      invariant: { id: 'INV-01', contract: 'Vault.sol' },
      engineResults: [{ engine: 'echidna', status: 'Falsified' }],
      // agent 自报与实际推导不一致，代码必须以推导值为准
      report: { overallStatus: 'PassedThisRound', regressionTestPath: '.audit/regression/POC-INV-01.js', manualReviewItems: [] },
    },
    {
      invariant: { id: 'INV-02', contract: 'Vault.sol' },
      engineResults: [{ engine: 'echidna', status: 'Passed' }],
      report: { overallStatus: 'Falsified', manualReviewItems: [] },
    },
    {
      invariant: { id: 'INV-03', contract: 'Vault.sol' },
      engineResults: [{ engine: 'echidna', status: 'ToolUnavailable' }],
      report: { overallStatus: 'PassedThisRound', manualReviewItems: [] },
    },
  ])

  assert.equal(summary.total, 3)
  assert.equal(summary.falsifiedCount, 1)
  assert.equal(summary.passedCount, 1)
  assert.equal(summary.skippedCount, 1)
})

test('汇总阻断项包含回归测试路径，并把 Inconclusive 引擎列入人工复核', () => {
  const summary = buildCampaignSummary([
    {
      invariant: { id: 'INV-01', contract: 'Vault.sol' },
      engineResults: [{ engine: 'echidna', status: 'Falsified' }],
      report: { regressionTestPath: '.audit/regression/POC-INV-01.js', manualReviewItems: [] },
    },
    {
      invariant: { id: 'INV-02', contract: 'Vault.sol' },
      engineResults: [{ engine: 'medusa', status: 'Inconclusive', statusReason: '原始输出缺少通过标记' }],
      report: { manualReviewItems: [] },
    },
  ], ['INV-04：流水线中间阶段失败，本轮没有结果'])

  assert.match(summary.blockingItems.join('\n'), /INV-01（Vault\.sol）：Falsified，回归测试 \.audit\/regression\/POC-INV-01\.js/)
  assert.match(summary.manualReviewItems.join('\n'), /INV-02：medusa 判定为 Inconclusive（原始输出缺少通过标记）/)
  assert.match(summary.manualReviewItems.join('\n'), /INV-04：流水线中间阶段失败/)
})

test('Falsified 归档缺少回归测试存在性证据时列入人工复核', () => {
  const issues = validateArchiveEvidence('Falsified', {
    regressionTestPath: '.audit/regression/POC-INV-01.js',
    regressionTestEvidence: 'MISSING',
    invariantsMdLineAfter: '| INV-01 | ... | FAILED - 见 .audit/regression/POC-INV-01.js |',
    invariantsMdUpdated: true,
  })
  assert.match(issues.join('\n'), /缺少存在性证据/)
})

test('Falsified 归档证据齐全时不产生复核项', () => {
  const issues = validateArchiveEvidence('Falsified', {
    regressionTestPath: '.audit/regression/POC-INV-01.js',
    regressionTestEvidence: 'EXISTS',
    invariantsMdLineAfter: '| INV-01 | ... | FAILED - 见 .audit/regression/POC-INV-01.js |',
    invariantsMdUpdated: true,
  })
  assert.deepEqual(issues, [])
})

test('Falsified 归档未声明更新 invariants.md 时列入复核', () => {
  const issues = validateArchiveEvidence('Falsified', {
    regressionTestPath: '.audit/regression/POC-INV-01.js',
    regressionTestEvidence: 'EXISTS',
    invariantsMdLineAfter: '| INV-01 | ... | FAILED - 见 .audit/regression/POC-INV-01.js |',
    invariantsMdUpdated: false,
  })
  assert.match(issues.join('\n'), /未声明更新 invariants\.md/)
})

test('Falsified 但没提供回归测试路径时列入人工复核', () => {
  const issues = validateArchiveEvidence('Falsified', {
    regressionTestEvidence: '',
    invariantsMdLineAfter: '| INV-01 | ... | FAILED - 见  |',
    invariantsMdUpdated: true,
  })
  assert.match(issues.join('\n'), /未提供回归测试路径/)
})

test('PassedThisRound 归档未更新 invariants.md 或缺少状态行时列入复核', () => {
  const issues = validateArchiveEvidence('PassedThisRound', {
    invariantsMdUpdated: false,
    invariantsMdLineAfter: '',
  })
  assert.match(issues.join('\n'), /未声明更新 invariants\.md/)
  assert.match(issues.join('\n'), /未返回更新后的状态行/)
})

test('Skipped 归档不得修改 invariants.md', () => {
  const issues = validateArchiveEvidence('Skipped', { invariantsMdUpdated: true })
  assert.match(issues.join('\n'), /不应修改 invariants\.md/)
})
