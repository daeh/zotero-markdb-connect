import { after, assert, before, describe, it } from 'zotero-plugin-scaffold/test'

import { config } from '../../package.json'
import { ScanMarkdownFiles } from '../../src/modules/mdbcScan'

import {
  countMenuRegistrations,
  getNewHook,
  getTestPlugin,
  menuIDs,
  reportDialogWindow,
  waitFor,
} from './helpers/plugin'

import type { Entry } from '../../src/mdbcTypes'

const fixtureCitationKey = 'mdbc-test-fixture'
const fixtureFilename = `@${fixtureCitationKey}.md`
const fixtureTag = 'ObsCite'

interface ScanInternals {
  sliceObjCustomRegex: (entries: Entry[], keyMap: Map<string, number[]>) => Entry[]
}

function makeEntry(zotkeys: string[]): Entry {
  return {
    citekey: '',
    citekey_metadata: '',
    citekey_title: '',
    name: 'fixture',
    path: fixtureFilename,
    zotids: [],
    zotkeys,
  }
}

describe('Markdown sync', function () {
  let item: Zotero.Item | undefined

  before(async function () {
    item = new Zotero.Item('journalArticle')
    item.libraryID = Zotero.Libraries.userLibraryID
    item.setField('title', 'MarkDB-Connect integration fixture')
    item.setField('citationKey', fixtureCitationKey)
    await item.saveTx()
  })

  after(async function () {
    if (item?.id) {
      await item.eraseTx()
    }
  })

  it('matches the fixture vault and updates the Zotero tag', async function () {
    assert.exists(item)
    const plugin = getTestPlugin()
    await plugin.hooks.syncMarkDB()

    const dataStore = plugin.hooks.DataStore()
    const entries = dataStore.data[item.id.toString()]

    assert.isTrue(dataStore.cleanrun)
    assert.deepEqual(dataStore.zotIds, [item.id])
    assert.lengthOf(entries ?? [], 1)
    assert.strictEqual(entries?.[0]?.name, `@${fixtureCitationKey}`)
    assert.isTrue(entries?.[0]?.path.endsWith(fixtureFilename))
    assert.isTrue(item.hasTag(fixtureTag))
  })

  it('shows both Markdown icons on menu items and submenus', async function () {
    assert.exists(item)
    const selected = item
    const win = Zotero.getMainWindow()
    const doc = win.document
    const { l10n } = doc
    assert.exists(l10n)
    const popupSet = doc.getElementById('zotero-itemmenu')?.parentElement
    assert.exists(popupSet)
    const icons = {
      'open-default': `chrome://${config.addonRef}/content/icons/open-note.svg`,
      'reveal': 'chrome://zotero/skin/16/universal/show-item.svg',
    }
    for (const uri of Object.values(icons)) {
      const image = doc.createElementNS('http://www.w3.org/1999/xhtml', 'img') as HTMLImageElement
      image.src = uri
      await image.decode()
    }

    // Give Gecko a separate popup so the library's own menu stays intact.
    const popup = doc.createXULElement('menupopup') as XULMenuPopupElement
    const { data } = getTestPlugin().hooks.DataStore()
    const original = data[selected.id]
    popupSet.appendChild(popup)
    try {
      for (const tag of ['menuitem', 'menu']) {
        data[selected.id] = tag === 'menuitem' ? [makeEntry([])] : [makeEntry([]), makeEntry([])]
        Zotero.MenuManager.updateMenuPopup(popup, 'main/library/item', {
          getContext: () => ({ items: [selected] }),
          skipGrouping: true,
        })
        // Gecko renders the icon on popupshowing. Fluent must preserve it.
        popup.dispatchEvent(new Event('popupshowing'))
        for (const [action, uri] of Object.entries(icons)) {
          const id = `${config.addonRef}-contextmenuitem-${action}`
          const element = popup.querySelector(`${tag}[data-l10n-id="${id}"]:not([hidden])`)
          assert.exists(element, `${tag} ${id}`)
          await l10n.translateElements([element])
          assert.isNotEmpty(element.getAttribute('label'), id)
          const icon = element.firstElementChild
          assert.exists(icon, id)
          assert.isTrue(icon.matches('img.menu-icon'), id)
          assert.include(win.getComputedStyle(icon)?.content, uri, id)
          if (tag === 'menu') assert.lengthOf(element.querySelectorAll('.mdbc-linked-entry'), 2, id)
        }
        popup.dispatchEvent(new Event('popuphidden'))
      }
    } finally {
      popup.remove()
      if (original) data[selected.id] = original
      else Reflect.deleteProperty(data, selected.id)
    }
  })

  it('publishes fresh links even when saving the tag fails', async function () {
    assert.exists(item)
    const plugin = getTestPlugin()
    const previous = plugin.hooks.DataStore().data
    item.removeTag(fixtureTag)
    await item.saveTx()
    const original = Object.getOwnPropertyDescriptor(item, 'saveTx')
    let attempted = false
    Object.defineProperty(item, 'saveTx', {
      configurable: true,
      value: () => {
        attempted = true
        return Promise.reject(new Error('Simulated tag write failure'))
      },
    })
    try {
      await plugin.hooks.syncMarkDB()
      const store = plugin.hooks.DataStore()
      assert.isTrue(attempted)
      assert.isFalse(store.cleanrun)
      assert.notStrictEqual(store.data, previous)
      assert.deepEqual(store.zotIds, [item.id])
      assert.isTrue(store.data[item.id]?.[0]?.path.endsWith(fixtureFilename))
    } finally {
      if (original) Object.defineProperty(item, 'saveTx', original)
      else Reflect.deleteProperty(item, 'saveTx')
      item.removeTag(fixtureTag)
      await plugin.hooks.syncMarkDB()
    }
  })

  it('drops a pending sync on shutdown without writing tags or replacing the previous matches', async function () {
    assert.exists(item)
    const plugin = getTestPlugin()
    await plugin.hooks.syncMarkDB()
    const before = plugin.hooks.DataStore().data
    item.removeTag(fixtureTag)
    await item.saveTx()
    try {
      const pending = plugin.hooks.syncMarkDB()
      plugin.data.alive = false
      await pending
      assert.isFalse(item.hasTag(fixtureTag))
      assert.strictEqual(plugin.hooks.DataStore().data, before)
    } finally {
      plugin.data.alive = true
      await plugin.hooks.syncMarkDB()
    }
  })

  it('accumulates and deduplicates every matched Zotero key', function () {
    const entry = makeEntry(['FIRSTKEY', 'SECONDKEY', 'FIRSTKEY'])
    const scanInternals = ScanMarkdownFiles as unknown as ScanInternals

    const result = scanInternals.sliceObjCustomRegex(
      [entry],
      new Map([
        ['FIRSTKEY', [11, 12]],
        ['SECONDKEY', [12, 13]],
      ]),
    )

    assert.deepEqual(result[0]?.zotids, [11, 12, 13])
  })

  it('registers the troubleshooting menu once a later scan fails or matches nothing', async function () {
    assert.exists(item)
    const plugin = getTestPlugin()
    const unregisterGlobalUI = getNewHook(plugin, 'unregisterGlobalUI')
    const registerGlobalUI = getNewHook(plugin, 'registerGlobalUI')
    const ensureTroubleshootMenu = getNewHook(plugin, 'ensureTroubleshootMenu')
    const win = Zotero.getMainWindow()

    const sourcedirPref = `${config.prefsPrefix}.sourcedir`
    const fixtureSourcedir = Zotero.Prefs.get(sourcedirPref, true)
    if (typeof fixtureSourcedir !== 'string') throw new TypeError(`${sourcedirPref} is not set to the fixture vault`)
    const emptyDir = PathUtils.join(Zotero.getTempDirectory().path, `mdbc-empty-vault-${String(Date.now())}`)
    const missingDir = `${emptyDir}-missing`
    await IOUtils.makeDirectory(emptyDir)

    const troubleshootCount = async (body: () => unknown) =>
      (await countMenuRegistrations(body)).get(menuIDs.troubleshoot) ?? 0
    const resetMenus = () => {
      unregisterGlobalUI()
      registerGlobalUI()
    }
    const useSourcedir = (path: string): void => {
      Zotero.Prefs.set(sourcedirPref, path, true)
    }

    try {
      // Clean scan with a match: not eligible.
      resetMenus()
      assert.strictEqual(await troubleshootCount(() => plugin.hooks.syncMarkDB()), 0)
      assert.isTrue(plugin.hooks.DataStore().cleanrun)
      assert.deepEqual(plugin.hooks.DataStore().zotIds, [item.id])

      // A later manual sync that matches nothing registers it once; further scans do not repeat it.
      useSourcedir(emptyDir)
      assert.strictEqual(await troubleshootCount(() => plugin.hooks.syncMarkDB()), 1)
      assert.strictEqual(
        await troubleshootCount(async () => {
          await plugin.hooks.syncMarkDB()
          plugin.hooks.onMainWindowLoad(win)
        }),
        0,
      )

      // Opening another window must preserve the most recent scan.
      useSourcedir(fixtureSourcedir)
      await plugin.hooks.syncMarkDB()
      resetMenus()
      assert.strictEqual(await troubleshootCount(() => ensureTroubleshootMenu()), 0)
      useSourcedir(emptyDir)
      assert.strictEqual(
        await troubleshootCount(() => {
          plugin.hooks.onMainWindowLoad(win)
        }),
        0,
      )
      assert.deepEqual(plugin.hooks.DataStore().zotIds, [item.id])

      // A sync that fails its configuration check counts as failed and keeps the previous mappings.
      useSourcedir(fixtureSourcedir)
      await plugin.hooks.syncMarkDB()
      resetMenus()
      useSourcedir(missingDir)
      assert.strictEqual(await troubleshootCount(() => plugin.hooks.syncMarkDB()), 1)
      assert.isFalse(plugin.hooks.DataStore().cleanrun)
      assert.deepEqual(plugin.hooks.DataStore().zotIds, [item.id])
    } finally {
      useSourcedir(fixtureSourcedir)
      await IOUtils.remove(emptyDir, { recursive: true })
      resetMenus()
      ensureTroubleshootMenu()
      await plugin.hooks.syncMarkDB()
    }
  })

  it('opens and closes the troubleshooting report dialog', async function () {
    const plugin = getTestPlugin()
    const sourcedirPref = `${config.prefsPrefix}.sourcedir`
    const fixtureSourcedir = Zotero.Prefs.get(sourcedirPref, true)
    if (typeof fixtureSourcedir !== 'string') throw new TypeError(`${sourcedirPref} is not set to the fixture vault`)
    const emptyDir = PathUtils.join(Zotero.getTempDirectory().path, `mdbc-report-vault-${String(Date.now())}`)
    await IOUtils.makeDirectory(emptyDir)

    try {
      // A scan that matches nothing makes the report eligible to open.
      Zotero.Prefs.set(sourcedirPref, emptyDir, true)
      plugin.hooks.syncMarkDBReport()

      const win = await waitFor(() => reportDialogWindow(plugin), 'the report dialog')
      const heading = await waitFor(
        () => (win.document.readyState === 'complete' ? (win.document.querySelector('h1') ?? false) : false),
        'the report heading',
      )
      assert.strictEqual(heading.textContent, config.addonName)
      const saveLabel = 'Save Full Debugging Logs'
      assert.strictEqual(win.document.getElementById('save')?.textContent, saveLabel)
      Zotero.Prefs.set(sourcedirPref, fixtureSourcedir, true)
      await plugin.hooks.syncMarkDB()
      assert.isFalse(win.closed)
      assert.strictEqual(win.document.getElementById('save')?.textContent, saveLabel)

      win.close()
      await waitFor(() => reportDialogWindow(plugin) === undefined, 'the report dialog to close')
    } finally {
      reportDialogWindow(plugin)?.close()
      Zotero.Prefs.set(sourcedirPref, fixtureSourcedir, true)
      await IOUtils.remove(emptyDir, { recursive: true })
      await plugin.hooks.syncMarkDB()
    }
  })
})
