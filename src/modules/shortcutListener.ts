import { KeyModifier } from 'zotero-plugin-toolkit'

import { shortcutKey, shortcutSelection, usableKey } from '../utils/shortcut'

interface NoteEditor extends Element {
  readonly item: Zotero.Item | null
}

// Adopted nodes may still have their original window's Element prototype.
function isElement(node: Node): node is Element {
  return node.nodeType === node.ELEMENT_NODE
}

export class ShortcutListener {
  private readonly binding: () => string
  private readonly open: (ids: number[]) => void
  private readonly delivered = new WeakSet<KeyboardEvent>()
  private readonly windows = new Map<Window, () => void>()

  constructor(binding: () => string, open: (ids: number[]) => void) {
    this.binding = binding
    this.open = open
  }

  // Toolkit also passes its cached modifier state. Only use the current keydown.
  readonly handle = (event: KeyboardEvent) => this.onKey(event)

  private onKey(event: KeyboardEvent, frame?: HTMLIFrameElement) {
    if (event.type !== 'keydown' || event.defaultPrevented || event.cancelBubble || this.delivered.has(event)) return
    const binding = this.binding()
    if (!binding) return
    const path = event.composedPath()
    if (
      path.some(
        (node) =>
          'localName' in node &&
          ['input', 'textbox', 'textarea', 'select', 'search-textbox'].includes(String(node.localName)),
      )
    )
      return
    const editable = path.some((node) => 'isContentEditable' in node && node.isContentEditable)
    if (editable && !frame) return
    if (!usableKey(event, Zotero.isMac, editable)) return
    const key = new KeyModifier(event)
    key.key = shortcutKey(event)
    if (!key.equals(binding)) return

    if (frame) {
      // Zotero reuses the frame across note switches. The old EditorInstance can
      // stay registered until its outstanding database transaction finishes.
      const editor = frame.closest<NoteEditor>('note-editor')
      const source = frame.contentWindow
      if (!editor || !source) return
      this.delivered.add(event)
      const item = editor.item
      // Let listeners registered later on the same target cancel the event.
      source.setTimeout(() => {
        if (
          this.binding() !== binding ||
          event.defaultPrevented ||
          source.closed ||
          !frame.isConnected ||
          frame.contentWindow !== source ||
          editor.item !== item
        )
          return
        this.open(item?.id ? [item.parentItemID || item.id] : [])
      }, 0)
      return
    }
    const source = event.view ?? Zotero.getMainWindows().find((win) => win === event.currentTarget)
    // Only the note listener can resolve an editor. Never substitute the
    // chrome window's selection for an event from an unrecognized frame.
    if (!source || source.frameElement?.closest('note-editor')) return
    const reader = Zotero.Reader._readers.find(
      (reader) => reader._iframeWindow && (reader._iframeWindow === source || reader._iframeWindow === source.parent),
    )
    const win = Zotero.getMainWindows().find((win) => win === source)
    if (!reader && !win) return
    this.delivered.add(event)
    this.open(
      shortcutSelection(
        reader,
        () => win,
        (id) => Zotero.Reader.getByTabID(id) || undefined,
      ),
    )
  }

  attach(win: Window) {
    if (this.windows.has(win)) return
    const frames = new Map<HTMLIFrameElement, () => void>()
    const sync = () => {
      for (const [frame, remove] of frames) {
        if (!frame.isConnected || frame.ownerDocument !== win.document) {
          remove()
          frames.delete(frame)
        }
      }
      for (const frame of win.document.querySelectorAll<HTMLIFrameElement>('note-editor iframe[id="editor-view"]')) {
        if (frames.has(frame)) continue
        // Moving a frame can attach it in the new window before the old
        // observer runs. Each owner must remove only its own listener.
        const handle = (event: KeyboardEvent) => this.onKey(event, frame)
        let current: Window | null = null
        const unbind = () => {
          if (current && !Components.utils.isDeadWrapper(current)) current.removeEventListener('keydown', handle)
          current = null
        }
        const bind = () => {
          unbind()
          current = frame.contentWindow
          current?.addEventListener('keydown', handle)
        }
        // Zotero's XUL editor starts at about:blank and initializes on
        // DOMContentLoaded. Also catch load across the content boundary.
        frame.addEventListener('DOMContentLoaded', bind)
        frame.addEventListener('load', bind, true)
        bind()
        frames.set(frame, () => {
          frame.removeEventListener('DOMContentLoaded', bind)
          frame.removeEventListener('load', bind, true)
          unbind()
        })
      }
    }
    const view = win.document.defaultView
    if (!view) return
    const observer = new view.MutationObserver((records) => {
      if (
        records.some((record) =>
          [...record.addedNodes, ...record.removedNodes].some(
            (node) =>
              isElement(node) &&
              (node.matches('note-editor, iframe[id="editor-view"]') ||
                node.querySelector('note-editor, iframe[id="editor-view"]')),
          ),
        )
      )
        sync()
    })
    observer.observe(win.document, { subtree: true, childList: true })
    this.windows.set(win, () => {
      observer.disconnect()
      for (const remove of frames.values()) remove()
    })
    sync()
  }

  detach(win: Window) {
    this.windows.get(win)?.()
    this.windows.delete(win)
  }

  shutdown() {
    for (const win of this.windows.keys()) this.detach(win)
  }
}
