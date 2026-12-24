import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { ChildProcess, SpawnOptionsWithoutStdio } from 'node:child_process'

interface DebuggerConnection {
  installTemporaryAddon(path: string): Promise<unknown>
  reloadAddon(id: string): Promise<void>
}

function running(pid: number) {
  try {
    // Signal zero checks existence only. Never terminate by PID or process pattern.
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false
    throw error
  }
}

export class ZoteroRun {
  private readonly profile: string
  private readonly profileLock: string
  private readonly dir: string
  private readonly token = randomUUID()
  private pid?: number
  private started = false
  private failure?: Error
  private cancelledAt = 0

  constructor(profile: string, checkout = process.cwd()) {
    this.profile = resolve(profile)
    this.dir = resolve(checkout, '.scaffold', 'mdbc-run.lock')
    this.profileLock = this.profile + '.mdbc-run.lock'
    mkdirSync(dirname(this.dir), { recursive: true })
    mkdirSync(dirname(this.profileLock), { recursive: true })
    this.lock(this.dir)
    try {
      this.lock(this.profileLock)
    } catch (error) {
      rmdirSync(this.dir)
      throw error
    }
  }

  private lock(path: string) {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
      throw new Error(
        'EEXIST: Zotero run lock already exists at ' +
          path +
          '. Check the runner and dedicated Zotero instance before removing stale locks. ' +
          'This run needs ' +
          this.dir +
          ' and ' +
          this.profileLock,
        { cause: error },
      )
    }
  }

  private request(quit?: number) {
    writeFileSync(
      join(this.dir, 'request.json'),
      JSON.stringify({ token: this.token, profile: realpathSync(this.profile), quit }),
    )
  }

  environment() {
    if (this.cancelledAt) throw new Error('Launch cancelled')
    this.request()
    this.started = true
    return { MDBC_RUN_DIR: this.dir, MDBC_RUN_TOKEN: this.token }
  }

  async launch<T extends ChildProcess>(spawn: (options: SpawnOptionsWithoutStdio) => T, env: NodeJS.ProcessEnv = {}) {
    const identity = this.environment()
    let child: T
    try {
      // Keep terminal Ctrl+C in Scaffold's group. Stay attached to the pipes
      // and wait for the acknowledged application to quit through the helper.
      child = spawn({ env: { ...env, ...identity }, detached: true })
      // Node reports some failures asynchronously before 'spawn'.
      await once(child, 'spawn')
    } catch (error) {
      this.started = false
      throw error
    }
    child.on('error', (error) => {
      this.failure = error
    })
    child.once('exit', (code, signal) => {
      // A successful launcher exit may be a handoff to the real application.
      if (code !== 0) this.failure = new Error('Zotero exited with ' + String(signal ?? code))
    })
    return child
  }

  checkStartup() {
    if (this.failure) throw this.failure
    if (this.expired) throw new Error('Connection cancelled')
  }

  cancel() {
    this.cancelledAt ||= Date.now()
  }

  get expired() {
    return !!this.cancelledAt && Date.now() - this.cancelledAt > 5000
  }

  async identify(remote: DebuggerConnection) {
    await remote.installTemporaryAddon(join(import.meta.dirname, 'zotero-runner'))
    const file = join(this.dir, 'instance.json')
    const deadline = Date.now() + 15000
    while (!existsSync(file)) {
      this.checkStartup()
      if (Date.now() > deadline) throw new Error('No process acknowledgement from Zotero')
      await delay(100)
    }
    const identity: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (
      !identity ||
      typeof identity !== 'object' ||
      !('token' in identity) ||
      identity.token !== this.token ||
      !('pid' in identity) ||
      typeof identity.pid !== 'number' ||
      !Number.isSafeInteger(identity.pid) ||
      identity.pid <= 0
    ) {
      throw new Error('Invalid Zotero process acknowledgement')
    }
    this.pid = identity.pid
  }

  async waitForExit() {
    while (this.pid && running(this.pid) && !this.cancelledAt) {
      if (this.failure) throw this.failure
      await delay(200)
    }
    if (this.failure) throw this.failure
  }

  async close(remote: DebuggerConnection) {
    this.cancel()
    const uncertain = () =>
      new Error(
        'Cannot confirm Zotero exit. Check the dedicated instance before clearing ' +
          this.dir +
          ' and ' +
          this.profileLock,
      )
    while (this.started && !this.pid && !this.expired && !this.failure) await delay(100)
    if (this.started) {
      if (!this.pid) throw uncertain()
      if (running(this.pid)) {
        this.request(this.pid)
        // Reload may lose its connection during quit. The PID is authoritative.
        void remote.reloadAddon('mdbc-runner@example.invalid').catch(() => undefined)
        const deadline = Date.now() + 15000
        while (running(this.pid)) {
          if (Date.now() >= deadline) throw uncertain()
          await delay(100)
        }
      }
    }
    rmdirSync(this.profileLock)
    rmSync(this.dir, { recursive: true })
    if (this.failure) throw this.failure
  }
}
