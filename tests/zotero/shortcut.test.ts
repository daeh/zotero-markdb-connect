import { assert, describe, it } from 'zotero-plugin-scaffold/test'

import { ShortcutListener } from '../../src/modules/shortcutListener'

import { getTestPlugin, waitFor } from './helpers/plugin'

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20))

function press(target: Element, key = 'P', code = 'KeyP') {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      view: target.ownerDocument.defaultView,
      bubbles: true,
      cancelable: true,
      key,
      code,
      ctrlKey: !Zotero.isMac,
      metaKey: Zotero.isMac,
      shiftKey: true,
    }),
  )
}

function noteFrame(item: { id: number; parentItemID?: number }) {
  const editor = Object.assign(document.createElement('note-editor'), { item })
  const frame = document.createElement('iframe')
  frame.id = 'editor-view'
  editor.append(frame)
  return { editor, frame }
}

function bodyOf(frame: HTMLIFrameElement) {
  const body = frame.contentDocument?.body
  assert.exists(body)
  body.contentEditable = 'true'
  return body
}

// Use an unbound key so the production callback cannot open a linked note.
// Emit keyup too, to leave Toolkit's keyboard state clean between probes.
function probe(win: Window) {
  // The reader's capture handlers expect an element target, as on a real
  // keystroke. Let the event bubble up to Toolkit's window listener.
  const target = win.document.documentElement
  for (const type of ['keydown', 'keyup']) {
    target.dispatchEvent(
      new KeyboardEvent(type, { view: win, key: 'F16', code: 'F16', bubbles: true, composed: true, cancelable: true }),
    )
  }
}

// Zotero Types 4.1 does not yet declare this Zotero 11 method.
function canTransfer(tabs: _ZoteroTypes.Zotero_Tabs): tabs is _ZoteroTypes.Zotero_Tabs & {
  moveToWindow: (id: string, win: _ZoteroTypes.MainWindow) => Promise<string | null>
} {
  return 'moveToWindow' in tabs && typeof tabs.moveToWindow === 'function'
}

describe('reader shortcut listener', function () {
  it('follows a split reader from its own main window to a library window', async function () {
    this.timeout(30000)
    const library = Zotero.getMainWindow()
    const keyboard = getTestPlugin().data.ztoolkit.Keyboard
    const received: number[][] = []
    const listener = new ShortcutListener(
      () => 'F16',
      (ids) => received.push(ids),
    )
    const parent = new Zotero.Item('journalArticle')
    const other = new Zotero.Item('book')
    let reader: _ZoteroTypes.ReaderInstance | undefined
    let delivered = 0
    const onKey = (event: KeyboardEvent) => {
      if (event.type === 'keydown' && event.key === 'F16') {
        delivered++
        listener.handle(event)
      }
    }
    const expectReaderShortcut = async (win: Window, label: string) => {
      const before = delivered
      // Toolkit attaches asynchronously. A single keypress must resolve to the parent item exactly once.
      await waitFor(() => {
        probe(win)
        return delivered > before
      }, 'Toolkit keydown in ' + label)
      assert.deepEqual(received.splice(0), [[parent.id]], label + ' shortcut target')
    }
    keyboard.register(onKey)
    try {
      for (const item of [parent, other]) {
        item.libraryID = Zotero.Libraries.userLibraryID
        item.setField('title', 'MarkDB reader ' + String(item.itemTypeID))
        await item.saveTx()
      }
      // The snapshot is entirely local. No external document or PDF viewer is needed.
      const attachment = await Zotero.Attachments.importFromSnapshotContent({
        url: 'https://example.invalid/reader.html',
        snapshotContent: '<html><head><title>Reader fixture</title></head><body>Offline snapshot</body></html>',
        parentItemID: parent.id,
      })
      await library.ZoteroPane.selectItems([other.id])
      const opened = await Zotero.Reader.open(attachment.id, undefined, { openInWindow: true })
      if (!opened) throw new Error('Could not open the snapshot in a reader window')
      reader = opened
      const owner = Zotero.getMainWindows().find((win) => win === opened._window)
      assert.exists(owner)
      assert.notStrictEqual(owner, library)
      assert.equal(owner.Zotero_Tabs.numTabs, 1)
      assert.equal(owner.Zotero_Tabs.selectedType, 'reader')
      assert.equal(library.Zotero_Tabs.selectedType, 'library')
      probe(library)
      probe(owner)
      assert.deepEqual(received.splice(0), [[other.id], [parent.id]])

      await opened._initPromise
      const internal = opened._internalReader
      await internal._primaryView.initializedPromise
      const outer = opened._iframeWindow
      assert.exists(outer)
      await expectReaderShortcut(outer, 'outer reader frame')
      internal.toggleVerticalSplit(true)
      const second = await waitFor(() => internal._secondaryView ?? undefined, 'secondary reader view')
      await second.initializedPromise
      const readerDoc = outer.document
      const primary = readerDoc.querySelector<HTMLIFrameElement>('#primary-view iframe')?.contentWindow
      const secondary = readerDoc.querySelector<HTMLIFrameElement>('#secondary-view iframe')?.contentWindow
      assert.exists(primary)
      assert.exists(secondary)
      assert.notStrictEqual(primary, secondary)
      await expectReaderShortcut(primary, 'primary reader view')
      await expectReaderShortcut(secondary, 'secondary reader view')

      const tabs = owner.Zotero_Tabs
      if (!canTransfer(tabs)) {
        throw new Error('Missing Zotero 11 tab transfer API')
      }
      const moved = await tabs.moveToWindow(opened.tabID, library)
      assert.equal(moved, opened.tabID)
      assert.strictEqual(opened._window, library)
      assert.equal(library.Zotero_Tabs.selectedID, opened.tabID)
      await expectReaderShortcut(library, 'library window with the moved reader selected')
      await expectReaderShortcut(primary, 'moved primary reader view')
      await expectReaderShortcut(secondary, 'moved secondary reader view')
    } finally {
      keyboard.unregister(onKey)
      reader?.close()
      if (parent.id) await parent.eraseTx()
      if (other.id) await other.eraseTx()
    }
  })
})

describe('note shortcut listener', function () {
  it('resolves the current note and lets editor commands win even on the same target', async function () {
    const received: number[][] = []
    let binding = 'accel,shift,p'
    const listener = new ShortcutListener(
      () => binding,
      (ids) => received.push(ids),
    )
    const { editor, frame } = noteFrame({ id: 20, parentItemID: 10 })
    document.body.append(editor)
    try {
      listener.attach(window)
      listener.attach(window)
      const body = bodyOf(frame)
      press(body)
      await waitFor(() => received.length === 1, 'first note shortcut')
      assert.deepEqual(received, [[10]])

      frame.contentWindow?.addEventListener(
        'keydown',
        (event) => {
          event.preventDefault()
        },
        { once: true },
      )
      press(body)
      binding = 'accel,shift,b'
      press(body, 'B', 'KeyB')
      binding = 'accel,shift,p'
      const input = body.ownerDocument.createElement('input')
      body.append(input)
      press(input)
      await pause()
      assert.deepEqual(received, [[10]])

      editor.item = { id: 30 }
      press(body)
      await waitFor(() => received.length === 2, 'standalone note')
      assert.deepEqual(received[1], [30])
      body.contentEditable = 'false'
      const toolbar = body.ownerDocument.createElement('button')
      body.append(toolbar)
      press(toolbar)
      await waitFor(() => received.length === 3, 'toolbar shortcut')
      assert.deepEqual(received[2], [30])
      binding = ''
      press(toolbar)
      await pause()
      assert.lengthOf(received, 3)
    } finally {
      listener.shutdown()
      editor.remove()
    }
  })

  it('binds a XUL content frame when its initial blank document is replaced', async function () {
    const received: number[][] = []
    const listener = new ShortcutListener(
      () => 'accel,shift,p',
      (ids) => received.push(ids),
    )
    const editor = Object.assign(document.createElement('note-editor'), { item: { id: 8, parentItemID: 7 } })
    const content = document.createXULElement('iframe')
    content.id = 'editor-view'
    content.setAttribute('type', 'content')
    editor.append(content)
    document.body.append(editor)
    try {
      const frame = editor.querySelector<HTMLIFrameElement>('iframe')
      assert.exists(frame)
      const blank = frame.contentDocument
      assert.exists(blank)
      listener.attach(window)
      frame.setAttribute('src', 'about:blank?markdb-note')
      await waitFor(
        () => frame.contentDocument !== blank && frame.contentDocument?.readyState === 'complete',
        'XUL editor navigation',
      )
      const body = bodyOf(frame)
      press(body)
      await waitFor(() => received.length === 1, 'XUL note shortcut')
      body.contentEditable = 'false'
      // Simulate the toolkit also seeing the same event, before the editor.
      frame.contentWindow?.addEventListener('keydown', listener.handle, true)
      try {
        press(body)
        await waitFor(() => received.length === 2, 'XUL non-editable shortcut')
        assert.deepEqual(received, [[7], [7]])
      } finally {
        frame.contentWindow?.removeEventListener('keydown', listener.handle, true)
      }
    } finally {
      listener.shutdown()
      editor.remove()
    }
  })

  it('binds lazy and reloaded frames, follows moves, and stops on detach', async function () {
    const received: number[][] = []
    const listener = new ShortcutListener(
      () => 'accel,shift,p',
      (ids) => received.push(ids),
    )
    const { editor, frame } = noteFrame({ id: 1 })
    const second = document.createElement('iframe')
    document.body.append(second)
    try {
      const other = second.contentWindow
      assert.exists(other)
      listener.attach(window)
      listener.attach(other)
      document.body.append(editor)
      await pause()
      press(bodyOf(frame))
      await waitFor(() => received.length === 1, 'lazy editor')
      const firstDocument = frame.contentDocument
      // Gecko blocks about:srcdoc in the parent process. Navigate the same
      // frame to a distinct local document, as in the XUL fixture above.
      frame.src = 'about:blank?markdb-reload'
      await waitFor(
        () => frame.contentDocument !== firstDocument && frame.contentDocument?.readyState === 'complete',
        'editor reload',
      )
      press(bodyOf(frame))
      await waitFor(() => received.length === 2, 'reloaded editor')
      other.document.body.append(editor)
      await pause()
      press(bodyOf(frame))
      await waitFor(() => received.length === 3, 'moved editor')
      listener.detach(other)
      press(bodyOf(frame))
      await pause()
      assert.deepEqual(received, [[1], [1], [1]])
    } finally {
      listener.shutdown()
      editor.remove()
      second.remove()
    }
  })
})
