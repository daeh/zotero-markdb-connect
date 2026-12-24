// A request made during a scan must see any edits made since that scan began.
// Only merge work that has yet to start. Dialogs never hold the queue.
type Present = () => void | Promise<void>
export class SyncQueue<K> {
  private ready = Promise.resolve()
  private readonly waiting = new Map<K, Promise<void>>()

  run(key: K, scan: () => Promise<Present | undefined>): Promise<void> {
    const pending = this.waiting.get(key)
    if (pending) return pending

    const work = this.ready.then(() => {
      this.waiting.delete(key)
      return scan()
    })
    this.ready = work.then(
      () => undefined,
      () => undefined,
    )
    const done = work.then((present) => present?.())
    this.waiting.set(key, done)
    return done
  }
}
