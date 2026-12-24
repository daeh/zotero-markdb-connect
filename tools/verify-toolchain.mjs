import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

import pkg from '../package.json' with { type: 'json' }

const require = createRequire(import.meta.url)
const compiler = require('@typescript/native/package.json')
const api = require('typescript/package.json')
assert.equal(pkg.devDependencies['@typescript/native'], 'npm:typescript@' + compiler.version)
assert.equal(pkg.devDependencies.typescript, 'npm:@typescript/typescript6@' + api.version)
assert.equal(compiler.name, 'typescript')
assert.equal(api.name, '@typescript/typescript6')
const version = execFileSync('tsc', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim()
assert.equal(version, 'Version ' + compiler.version)
const parser = createRequire(require.resolve('@typescript-eslint/parser'))
const estree = createRequire(parser.resolve('@typescript-eslint/typescript-estree'))
assert.equal(estree.resolve('typescript'), require.resolve('typescript'))
assert.match(estree('typescript').version, /^6\.0\./)
console.log(
  'Compiler ' + compiler.version + ', lint API ' + estree('typescript').version + ' (package ' + api.version + ')',
)

// These packages expose only ESM import entries. Follow each consumer's actual
// node_modules search path, including Yarn's pnpm-style virtual store.
function installed(parent, name) {
  const dir = createRequire(parent)
    .resolve.paths(name)
    ?.map((base) => join(base, name))
    .find((path) => existsSync(join(path, 'package.json')))
  assert.ok(dir, 'Missing ' + name)
  const root = realpathSync(dir)
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const key = name + '@npm:' + manifest.version
  assert.ok(pkg.resolutions[key]?.startsWith('patch:'), 'Unreviewed Scaffold dependency ' + key)
  return join(root, manifest.exports['.'].import)
}
const scaffold = import.meta.resolve('zotero-plugin-scaffold')
const core = installed(scaffold, '@zotero-plugin/core')
const tester = installed(scaffold, '@zotero-plugin/tester')
const runner = installed(core, '@zotero-plugin/zotero-runner')
assert.equal(installed(tester, '@zotero-plugin/zotero-runner'), runner)
assert.equal(installed(tester, '@zotero-plugin/core'), core)
for (const consumer of [core, tester]) {
  const source = readFileSync(consumer, 'utf8')
  assert.match(source, /await Promise\.allSettled\(\[\w+\.exit\(\)/)
  assert.match(source, /\.waitForExit\(\)/)
}
const testSource = readFileSync(tester, 'utf8')
assert.match(testSource, /!reporter\.complete/)
assert.match(testSource, /reporter\.passed <= 0/)
assert.match(testSource, /reporter\.failed !== 0/)
assert.match(testSource, /callHook\("test:run"/)
const source = readFileSync(runner, 'utf8')
assert.match(source, /session\.launch\(/)
assert.match(source, /run\?\.checkStartup\(/)
assert.match(source, /session\.identify\(/)
assert.doesNotMatch(source, /pkill|pgrep|killZoteroByProfile|taskkill/i)
for (const file of ['runner.ts', 'zotero-runner/bootstrap.js', 'zotero-runner/manifest.json']) {
  assert.ok(existsSync(resolve(import.meta.dirname, file)), 'Missing development helper ' + file)
}
