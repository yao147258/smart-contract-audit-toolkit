import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// SCOPE_PATH / CONFIRMED_MARK 在 generate-scope-template.js 与 smart-contract-audit-pipeline.js
// 各自定义（两个 workflow 脚本不能互相 import），过去只靠注释约定"改动时两处必须同步"。
// 这个测试把约定变成硬性断言：任何一处改动不同步，测试立刻红。
const read = file => readFileSync(fileURLToPath(new URL(`../workflows/${file}`, import.meta.url)), 'utf8')

const extractConst = (source, name, file) => {
  const match = source.match(new RegExp(`const ${name} = '([^']+)'`))
  assert.ok(match, `workflows/${file} 中未找到 const ${name}`)
  return match[1]
}

test('SCOPE_PATH / CONFIRMED_MARK 在两个 workflow 间保持一致', () => {
  const pipeline = read('smart-contract-audit-pipeline.js')
  const scope = read('generate-scope-template.js')

  assert.equal(
    extractConst(pipeline, 'SCOPE_PATH', 'smart-contract-audit-pipeline.js'),
    extractConst(scope, 'SCOPE_PATH', 'generate-scope-template.js'),
    'SCOPE_PATH 两处不同步：pipeline 会因找不到文件而永久早退'
  )
  assert.equal(
    extractConst(pipeline, 'CONFIRMED_MARK', 'smart-contract-audit-pipeline.js'),
    extractConst(scope, 'CONFIRMED_MARK', 'generate-scope-template.js'),
    'CONFIRMED_MARK 两处不同步：已签字的假设会被门禁误判为未确认'
  )
})
