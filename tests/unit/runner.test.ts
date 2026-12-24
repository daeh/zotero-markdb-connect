import assert from 'node:assert/strict'
import { ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ZoteroRun } from '../../tools/runner.ts'

const remote = {
  installTemporaryAddon: () => Promise.resolve(),
  reloadAddon: () => Promise.reject(new Error('Unexpected reload')),
}

void test('lock contention never removes an existing profile and cancellation prevents launch', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'markdb-run-'))
  t.after(() => {
    rmSync(root, { recursive: true })
  })
  const profile = join(root, 'profile')
  mkdirSync(profile)
  const sentinel = join(profile, 'marker')
  writeFileSync(sentinel, 'untouched')
  const run = new ZoteroRun(profile, root)
  assert.throws(
    () => new ZoteroRun(profile, root),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /Check the runner and dedicated Zotero instance/)
      assert.ok(error.message.includes(join(root, '.scaffold', 'mdbc-run.lock')))
      assert.ok(error.message.includes(profile + '.mdbc-run.lock'))
      return true
    },
  )
  assert.throws(() => new ZoteroRun(profile, join(root, 'other')), /EEXIST/)
  run.cancel()
  assert.throws(() => run.environment(), /cancelled/)
  await run.close(remote)
  const next = new ZoteroRun(profile, root)
  await next.close(remote)
  assert.equal(readFileSync(sentinel, 'utf8'), 'untouched')
})

void test('the runner rejects a Zotero process with the wrong token', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'markdb-owner-'))
  t.after(() => {
    rmSync(root, { recursive: true })
  })
  const run = new ZoteroRun(root, join(root, 'checkout'))
  t.after(() => {
    rmSync(root + '.mdbc-run.lock', { recursive: true, force: true })
  })
  const { MDBC_RUN_DIR: dir } = run.environment()
  writeFileSync(join(dir, 'instance.json'), JSON.stringify({ token: 'other', pid: process.pid }))
  await assert.rejects(run.identify(remote), /acknowledgement/)
  assert.ok(existsSync(dir))
})

for (const scenario of ['handoff', 'early exit', 'refused quit']) {
  void test('runner waits for the acknowledged process on ' + scenario, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'markdb-exit-'))
    t.after(() => {
      rmSync(root, { recursive: true })
    })
    const profile = join(root, 'profile')
    mkdirSync(profile)
    const run = new ZoteroRun(profile, root)
    const { MDBC_RUN_DIR: dir, MDBC_RUN_TOKEN: token } = run.environment()
    const pid = 123
    let present = scenario !== 'early exit'
    let clock = 1000
    const reloads: string[] = []
    t.mock.method(Date, 'now', () => clock)
    t.mock.method(process, 'kill', (target: number, signal: number) => {
      assert.equal(target, pid)
      assert.equal(signal, 0)
      if (!present) throw Object.assign(new Error('exited'), { code: 'ESRCH' })
      if (reloads.length) clock += 16000
      return true
    })
    const connection = {
      installTemporaryAddon() {
        writeFileSync(join(dir, 'instance.json'), JSON.stringify({ pid, token }))
        return Promise.resolve()
      },
      reloadAddon(id: string) {
        reloads.push(id)
        if (scenario !== 'refused quit') present = false
        return Promise.reject(new Error('debugger disconnected'))
      },
    }
    if (scenario === 'handoff') run.cancel()
    await run.identify(connection)
    if (scenario === 'early exit') await run.waitForExit()
    if (scenario === 'refused quit') {
      await assert.rejects(run.close(connection), /Cannot confirm Zotero exit/)
      assert.ok(existsSync(dir))
      assert.ok(existsSync(profile + '.mdbc-run.lock'))
    } else {
      await run.close(connection)
      assert.ok(!existsSync(dir))
      await new ZoteroRun(profile, root).close(remote)
    }
    assert.deepEqual(reloads, scenario === 'early exit' ? [] : ['mdbc-runner@example.invalid'])
  })
}

void test('synchronous and asynchronous spawn failures release locks for retry', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'markdb-spawn-'))
  t.after(() => {
    rmSync(root, { recursive: true })
  })
  const profile = join(root, 'profile')
  mkdirSync(profile)
  for (const immediate of [true, false]) {
    const run = new ZoteroRun(profile, root)
    await assert.rejects(
      run.launch(() => {
        if (immediate) throw new Error('launch failed')
        const child = new ChildProcess()
        queueMicrotask(() => child.emit('error', new Error('launch failed')))
        return child
      }),
      /launch failed/,
    )
    await run.close(remote)
  }
  await new ZoteroRun(profile, root).close(remote)
})

void test('the launcher runs outside the terminal signal group and stays tracked until exit', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'markdb-group-'))
  t.after(() => {
    rmSync(root, { recursive: true })
  })
  const profile = join(root, 'profile')
  mkdirSync(profile)
  const run = new ZoteroRun(profile, root)
  // Signal zero only probes for the child's own process group. It sends no signal.
  const probe = `
    if (process.platform !== 'win32') process.kill(-process.pid, 0)
    if (!process.env.MDBC_RUN_TOKEN || process.env.RUN_TEST !== 'yes') process.exit(1)
  `
  const child = await run.launch(
    (options) => {
      assert.equal(options.detached, true)
      assert.notEqual(options.windowsHide, true)
      assert.ok(options.env?.MDBC_RUN_DIR && options.env.MDBC_RUN_TOKEN)
      const processHandle = spawn(process.execPath, ['-e', probe], options)
      writeFileSync(
        join(options.env.MDBC_RUN_DIR, 'instance.json'),
        JSON.stringify({ token: options.env.MDBC_RUN_TOKEN, pid: processHandle.pid }),
      )
      return processHandle
    },
    { RUN_TEST: 'yes' },
  )
  const closed = once(child, 'close')
  await run.identify(remote)
  run.cancel()
  assert.deepEqual(await closed, [0, null])
  await run.close(remote)
  await new ZoteroRun(profile, root).close(remote)
})

void test('a failed launcher interrupts debugger retries but a successful handoff does not', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'markdb-handoff-'))
  t.after(() => {
    rmSync(root, { recursive: true })
  })
  for (const code of [0, 1]) {
    const profile = join(root, String(code), 'profile')
    mkdirSync(profile, { recursive: true })
    const run = new ZoteroRun(profile, join(root, String(code)))
    const child = await run.launch(() => {
      const process = new ChildProcess()
      queueMicrotask(() => process.emit('spawn'))
      return process
    })
    child.emit('exit', code, null)
    if (code) {
      assert.throws(() => {
        run.checkStartup()
      }, /exited with 1/)
      await assert.rejects(run.close(remote), /Cannot confirm Zotero exit/)
      assert.ok(existsSync(profile + '.mdbc-run.lock'))
    } else {
      assert.doesNotThrow(() => {
        run.checkStartup()
      })
    }
  }
})
