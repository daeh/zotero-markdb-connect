import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Script } from 'node:vm'

import { createDevServer, createTester } from 'zotero-plugin-scaffold'

// Exercise the installed CLI signal handler and patched consumer functions.
// Substitute the process, filesystem, watcher, and Zotero boundary so no test
// starts a server, touches a profile, or signals the real process.
const cli: unknown = await import(import.meta.resolve('zotero-plugin-scaffold/cli'))
assert.ok(cli && typeof cli === 'object' && 'runCommand' in cli && typeof cli.runCommand === 'function')
const runCommand = cli.runCommand.toString()
const noop = () => undefined

function command(serve: boolean) {
  const flags = { startArgs: [], prebuild: true, watch: true, entries: [] }
  const build = Promise.withResolvers<undefined>()
  const building = Promise.withResolvers<undefined>()
  const watching = Promise.withResolvers<undefined>()
  const stopped = Promise.withResolvers<undefined>()
  const exited = Promise.withResolvers<undefined>()
  const shutdown = Promise.withResolvers<undefined>()
  const proc = Object.assign(new EventEmitter(), {
    env: {},
    exitCode: 0,
    hasExited: false,
    exit() {
      this.hasExited = true
      exited.resolve(undefined)
    },
  })
  const state = { launches: 0, disposals: 0, watcherClosed: false }
  const reporter = { complete: true, passed: 2, failed: 0, start: noop, stop: noop }
  const ctx = {
    logger: { info: noop, error: noop },
    hooks: { callHook: noop },
    config: { devServer: flags, test: flags, dist: 'build', source: [], watchIgnore: [] },
  }
  const scope = {
    process: proc,
    join,
    loadConfig: () => ctx,
    createBuilder: () => ({
      run() {
        building.resolve(undefined)
        return build.promise
      },
      dispose: noop,
    }),
    watch() {
      watching.resolve(undefined)
      return {
        close() {
          state.watcherClosed = true
        },
      }
    },
    ZoteroRunner: class {
      binaryInfo = {}
      run() {
        state.launches++
      }
      waitForExit() {
        return stopped.promise
      }
      exit() {
        state.disposals++
        return shutdown.promise
      }
    },
    TestHttpReporter: function () {
      return reporter
    },
    TestBundler: class {
      generate = noop
      dispose = noop
    },
    TESTER_PROFILE_DIR: 'profile',
    TESTER_DATA_DIR: 'data',
    TESTER_PLUGIN_DIR: 'plugin',
    TESTER_PLUGIN_ID: 'test',
    DEFAULT_TEST_PREFS: {},
    mkdir: noop,
    rm: noop,
  }
  const create = serve ? createDevServer : createTester
  const script = new Script('(' + runCommand + ')(' + create.toString() + ', {})')
  const done: unknown = script.runInNewContext(scope)
  return { state, proc, reporter, build, building, watching, stopped, exited, shutdown, done }
}

for (const serve of [true, false]) {
  const name = serve ? 'serve' : 'test watch'
  void test(name + ' cancels a pending build without spawning Zotero', { timeout: 3000 }, async () => {
    const run = command(serve)
    await run.building.promise
    assert.ok(run.proc.emit('SIGINT'))
    run.build.resolve(undefined)
    run.shutdown.resolve(undefined)
    await Promise.all([run.done, run.exited.promise])
    assert.equal(run.state.launches, 0)
    assert.equal(run.state.disposals, 1)
  })

  void test(name + ' waits for shutdown on Ctrl-C and preserves a quit failure', { timeout: 3000 }, async () => {
    const run = command(serve)
    run.build.resolve(undefined)
    await run.watching.promise
    assert.ok(run.proc.emit('SIGINT'))
    assert.equal(run.state.disposals, 1)
    assert.ok(run.state.watcherClosed)
    assert.equal(run.proc.exitCode, 0)
    await setImmediate()
    assert.equal(run.proc.hasExited, false)
    run.shutdown.reject(new Error('refused quit'))
    await Promise.all([run.done, run.exited.promise])
    assert.equal(run.proc.exitCode, 1)
    assert.equal(run.state.disposals, 1)
  })
}

void test(
  'test watch requires a completed positive report and preserves an existing error code',
  { timeout: 3000 },
  async () => {
    for (const [report, initial, expected] of [
      [{ complete: false }, 0, 1],
      [{ passed: 0 }, 0, 1],
      [{ failed: 1 }, 0, 1],
      [{}, 0, 0],
      [{}, 1, 1],
    ] as const) {
      const run = command(false)
      run.proc.exitCode = initial
      Object.assign(run.reporter, report)
      run.build.resolve(undefined)
      await run.watching.promise
      run.shutdown.resolve(undefined)
      run.stopped.resolve(undefined)
      await run.done
      assert.equal(run.proc.exitCode, expected)
      assert.equal(run.state.disposals, 1)
    }
  },
)
