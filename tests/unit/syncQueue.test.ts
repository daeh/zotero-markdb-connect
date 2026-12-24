import assert from 'node:assert/strict'
import { test } from 'node:test'

import { SyncQueue } from '../../src/utils/syncQueue.ts'

void test('a mid-scan edit is included in one queued follow-up and diagnostic work is distinct', async () => {
  const queue = new SyncQueue<string>()
  const started = Promise.withResolvers<undefined>()
  const unblock = Promise.withResolvers<undefined>()
  let file = 'before'
  const seen: string[] = []
  const scan = async () => {
    const value = file
    started.resolve(undefined)
    await unblock.promise
    seen.push(value)
    return undefined
  }
  const first = queue.run('sync', scan)
  await started.promise
  file = 'after'
  const follow = queue.run('sync', scan)
  assert.equal(follow, queue.run('sync', scan))
  const debug = queue.run('debug', scan)
  assert.deepEqual(seen, [])
  unblock.resolve(undefined)
  await Promise.all([first, follow, debug])
  assert.deepEqual(seen, ['before', 'after', 'after'])
})

void test('an open report and a failed scan never block later work', async () => {
  const queue = new SyncQueue<string>()
  const close = Promise.withResolvers<undefined>()
  const open = queue.run('report', () => Promise.resolve(() => close.promise))
  await assert.rejects(
    queue.run('sync', () => Promise.reject(new Error('scan error'))),
    /scan error/,
  )
  await queue.run('sync', () => Promise.resolve(undefined))
  close.resolve(undefined)
  await open
})
