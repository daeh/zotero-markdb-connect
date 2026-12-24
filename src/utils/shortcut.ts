interface Key {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  isComposing: boolean
  repeat: boolean
  getModifierState: (modifier: 'AltGraph') => boolean
}

// Use the displayed letter on alternate layouts. Option, shifted digits and
// non-Latin layouts can produce a symbol instead of the physical accelerator.
export function shortcutKey(e: Pick<Key, 'key' | 'code'>): string {
  // Toolkit strips literal spaces from serialized shortcuts.
  if (e.key === ' ') return 'Space'
  if (/^[a-z0-9]$/i.test(e.key)) return e.key.toLowerCase()
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase()
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5)
  return /^(Shift|Meta|OS|Control|Ctrl|Alt|AltGraph|CapsLock|Dead|Process|Unidentified)$/.test(e.key) ? '' : e.key
}

export function usableKey(e: Key, mac: boolean, noteBody: boolean): boolean {
  const letter = shortcutKey(e)
  if (e.repeat || e.isComposing || !letter) return false
  const accel = mac ? e.metaKey : e.ctrlKey
  if (accel && letter === 'a' && !e.shiftKey && !e.altKey) return false
  if (!noteBody) return true
  if (!(e.ctrlKey || e.altKey || (mac && e.metaKey))) return false
  if (letter === 'Space' || e.key === 'Dead' || (!mac && e.getModifierState('AltGraph'))) return false
  if (mac && e.altKey && !e.metaKey && !e.ctrlKey && e.key.length === 1) return false
  // Native editing commands need not set defaultPrevented.
  if (/^(Arrow|Home$|End$|PageUp$|PageDown$|Delete$|Backspace$|Enter$|Tab$|Insert$)/.test(e.key)) return false
  if (accel && /^[abcfikuvxyz]$/.test(letter)) return false
  if (mac && e.ctrlKey && /^[abdefhknoptuvwy]$/.test(letter)) return false
  return true
}

interface Item {
  id: number
  parentItemID?: number | false
}

interface ShortcutWindow {
  Zotero_Tabs: { selectedID: string; selectedType: string }
  ZoteroPane: { getSelectedItems(): Item[] }
}

interface ItemView {
  _item?: Item
}

// A focused frame owns the selection even while it has no item. Never fall
// through to the library behind a side pane, a moved tab, or a closing reader.
export function shortcutSelection(
  focused: ItemView | undefined,
  owner: () => ShortcutWindow | undefined,
  readerByTab: (id: string) => ItemView | undefined,
): number[] {
  const target = (item?: Item) => (item ? [item.parentItemID || item.id] : [])
  if (focused) return target(focused._item)
  const win = owner()
  if (!win) return []
  const tabs = win.Zotero_Tabs
  if (tabs.selectedType === 'reader') return target(readerByTab(tabs.selectedID)?._item)
  if (tabs.selectedType === 'note') return target(win.ZoteroPane.getSelectedItems()[0])
  if (tabs.selectedType === 'library') return win.ZoteroPane.getSelectedItems().map((item) => item.id)
  return []
}
