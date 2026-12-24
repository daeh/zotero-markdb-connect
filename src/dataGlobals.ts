import type { Entry } from './mdbcTypes'

export class MatchStore {
  private clean = true
  private readonly entries: Record<string, Entry[]> = {}
  private readonly ids: number[] = []

  markFail() {
    this.clean = false
  }
  isClean() {
    return this.clean
  }
  numberRecords() {
    return this.ids.length
  }
  data() {
    return this.entries
  }
  zotIds() {
    return this.ids
  }
  checkForZotId(id: number) {
    return Object.hasOwn(this.entries, id)
  }
  getEntryList(id: number) {
    return this.entries[id] ?? []
  }

  addEntry(id: number, entry: Entry) {
    if (!this.checkForZotId(id)) this.ids.push(id)
    ;(this.entries[id] ??= []).push(entry)
  }

  dump() {
    return { cleanrun: this.clean, data: this.entries, zotIds: this.ids }
  }
}

// Keep the previous matches available until the next scan finishes.
export let DataManager = new MatchStore()
export function publishMatches(matches: MatchStore) {
  DataManager = matches
}
