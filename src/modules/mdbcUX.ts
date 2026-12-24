import { config } from '../../package.json'
import { DataManager } from '../dataGlobals'
import { getLocaleID, getString } from '../utils/locale'
import { getPref, setPref } from '../utils/prefs'

import { getErrorMessage, Logger, trace } from './mdbcLogger'
import { getParam } from './mdbcParam'
import { ShortcutListener } from './shortcutListener'

import type {
  Entry,
  notificationData,
  NotificationMessage,
  NotificationType,
  NotifyCreateLineOptions,
  ZoteroIconURI,
} from '../mdbcTypes'

const favIcon = `chrome://${config.addonRef}/content/icons/favicon.png` as const

const additionalIcons = [favIcon, 'chrome://zotero/skin/16/universal/plus.svg'] as const
type AddonIconURI = (typeof additionalIcons)[number]
type IconURI = AddonIconURI | ZoteroIconURI

export class Notifier {
  // Zotero 10 removed the flat PNG icon set; these come from the 16/universal SVG set.
  static readonly notificationTypes: Record<NotificationType, IconURI> = {
    addon: favIcon,
    success: 'chrome://zotero/skin/16/universal/tick.svg',
    error: 'chrome://zotero/skin/16/universal/cross.svg',
    warn: 'chrome://zotero/skin/16/universal/report.svg',
    info: 'chrome://zotero/skin/16/universal/info.svg',
    debug: 'chrome://zotero/skin/16/universal/dialog-options.svg',
    config: 'chrome://zotero/skin/16/universal/options.svg',
    itemsadded: 'chrome://zotero/skin/16/universal/plus.svg',
    itemsremoved: 'chrome://zotero/skin/16/universal/minus.svg',
  }

  static notify(data: notificationData): void {
    if (!addon.data.alive) return
    const header = `${config.addonName} : ${data.title}`

    let messageArray: NotificationMessage[]
    try {
      if (!('messageArray' in data) || !Array.isArray(data.messageArray) || data.messageArray.length === 0) {
        if (!data.body || !data.type) return
        messageArray = [{ body: data.body, type: data.type }]
      } else {
        messageArray = data.messageArray
      }
    } catch (err) {
      Logger.log('Notifier', `ERROR: ${getErrorMessage(err)}`, false, 'error')
      return
    }

    const timeout = 5 // seconds
    const ms = 1000
    const popupWin = new ztoolkit.ProgressWindow(header, {
      closeOnClick: true,
      closeTime: timeout * ms,
      closeOtherProgressWindows: false,
    })

    for (const message of messageArray) {
      const type = message.type || 'addon'

      const lineOptions: NotifyCreateLineOptions = {
        text: message.body,
        icon: this.notificationTypes[type],
        progress: 100,
      }
      popupWin.createLine(lineOptions)
    }

    popupWin.show()
  }
}

export class systemInterface {
  @trace
  static async dumpDebuggingLog(data: string) {
    const filename = `${config.addonName.replace('-', '')}-logs.json`

    const filepathstr = await new ztoolkit.FilePicker(
      `Save ${config.addonName} Debugging Logs`,
      'save',
      [
        ['JSON File(*.json)', '*.json'],
        ['Any', '*.*'],
      ],
      filename,
    ).open()

    if (!filepathstr || !addon.data.alive) return

    Logger.log('saveDebuggingLog', `Saving to ${filepathstr}`, false, 'info')

    await Zotero.File.putContentsAsync(filepathstr, data)
  }

  @trace
  static async dumpJsonFile(data: string, title: string, filename: string) {
    if (!data) {
      Logger.log(
        'saveJsonFile',
        `ERROR No data to save. \n  filename :: ${filename} \n  title :: ${title} \n  data :: ${data}`,
        false,
        'error',
      )
    }

    const filepathstr = await new ztoolkit.FilePicker(
      title,
      'save',
      [
        ['JSON File(*.json)', '*.json'],
        ['Any', '*.*'],
      ],
      filename,
    ).open()

    if (!filepathstr || !addon.data.alive) return

    Logger.log('saveJsonFile', `Saving to ${filepathstr}`, false, 'info')

    await Zotero.File.putContentsAsync(filepathstr, data)
  }

  @trace
  static showSelectedItemMarkdownInFilesystem(entry_res: Entry): void {
    try {
      const fileObj = Zotero.File.pathToFile(entry_res.path)
      fileObj.normalize()
      if (fileObj.isFile()) {
        try {
          fileObj.reveal()
          Logger.log('showSelectedItemMarkdownInFilesystem', `Revealing ${fileObj.path}`, false, 'info')
        } catch (err) {
          // reveal() is unavailable on some platforms, including Linux.
          Zotero.launchFile(fileObj.parent.path)
          Logger.log(
            'showSelectedItemMarkdownInFilesystem',
            `Reveal failed, falling back to opening parent directory of ${fileObj.path}`,
            false,
            'warn',
          )
        }
      }
    } catch (err) {
      Logger.log(
        'showSelectedItemMarkdownInFilesystem',
        `ERROR :: ${entry_res?.path} :: ${getErrorMessage(err)}`,
        false,
        'warn',
      )
    }
  }

  @trace
  static openFileSystemPath(entry_res: Entry): void {
    try {
      const fileObj = Zotero.File.pathToFile(entry_res.path)
      fileObj.normalize()
      if (fileObj.isFile()) {
        Zotero.launchFile(fileObj.path)
        Logger.log('openFileSystemPath', `Revealing ${fileObj.path}`, false, 'info')
      }
    } catch (err) {
      Logger.log('openFileSystemPath', `ERROR :: ${entry_res?.path} :: ${getErrorMessage(err)}`, false, 'warn')
    }
  }

  @trace
  static openObsidianURI(entry_res: Entry): void {
    try {
      const uri_spec = getParam.obsidianresolve().value
      const paneType = getParam.obsidianpanetype().value
      const vaultnameParam = getParam.obsidianvaultname()
      // Encoding here would double-encode workaround values entered for vault names
      // with spaces: https://github.com/Taitava/obsidian-shellcommands/discussions/412
      const vaultKey = vaultnameParam.valid ? `vault=${vaultnameParam.value}&` : ''

      const fileKey =
        uri_spec === 'file'
          ? `file=${encodeURIComponent(entry_res.name)}`
          : `path=${encodeURIComponent(entry_res.path)}`

      const paneKey = paneType === 'active' ? '' : `&paneType=${paneType}`

      const uri = `obsidian://open?${vaultKey}${fileKey}${paneKey}`
      Zotero.launchURL(uri)

      Logger.log('openObsidianURI', `Launching ${entry_res.path} :: ${uri}`, false, 'info')
    } catch (err) {
      Logger.log('openObsidianURI', `ERROR :: ${entry_res?.path} :: ${getErrorMessage(err)}`, false, 'warn')
    }
  }

  @trace
  static openLogseqURI(entry_res: Entry): void {
    try {
      const fileObj = Zotero.File.pathToFile(entry_res.path)
      fileObj.normalize()
      const filename = fileObj.leafName
      const filenamebase = filename.replace(/\.md$/i, '')

      let graphName = ''
      const graphNameParam = getParam.logseqgraph()
      if (graphNameParam.valid) {
        graphName = graphNameParam.value
      } else {
        // Infer the graph name from the note's grandparent directory.
        try {
          graphName = fileObj.parent.parent.leafName
        } catch (err) {
          Logger.log('openLogseqURI', `ERROR :: ${entry_res?.path} :: ${getErrorMessage(err)}`, false, 'warn')
          graphName = ''
        }
      }

      if (graphName === '') {
        Notifier.notify({
          title: 'Error',
          body: `logseq graph name not found. Set the graph name in the ${config.addonName} preferences.`,
          type: 'error',
        })
        throw new Error('graphName not resolved')
      }

      const fileKey = `page=${filenamebase}`
      const uri = `logseq://graph/${graphName}?${fileKey}`

      Zotero.launchURL(uri)

      Logger.log('openLogseqURI', `Launching ${entry_res.path} :: ${uri}`, false, 'info')
    } catch (err) {
      Logger.log('openLogseqURI', `ERROR :: ${entry_res?.path} :: ${getErrorMessage(err)}`, false, 'warn')
    }
  }
}

type MenuName = 'sync' | 'troubleshoot' | 'itemOpen' | 'itemReveal' | 'itemOpenSubmenu' | 'itemRevealSubmenu'

const menuNames: readonly MenuName[] = [
  'sync',
  'troubleshoot',
  'itemOpen',
  'itemReveal',
  'itemOpenSubmenu',
  'itemRevealSubmenu',
]

// Keys returned by Zotero.MenuManager.registerMenu, so unregistering uses Zotero's own namespacing.
const registeredMenus = new Map<MenuName, string>()

function registerMenu<T extends _ZoteroTypes.MenuManager.ValidTarget>(
  name: MenuName,
  options: _ZoteroTypes.MenuManager.MenuOptions<T>,
): string | false {
  const existing = registeredMenus.get(name)
  if (existing) return existing
  const key = Zotero.MenuManager.registerMenu(options)
  if (key) registeredMenus.set(name, key)
  return key
}

// MenuManager owns the outer menu. Each popup owns its entries and callbacks.
export function populateLinkedNotes<T extends { name: string }>(
  menu: Element,
  entries: readonly T[],
  dispatch: (entry: T) => void,
) {
  const popup = menu.querySelector('menupopup')
  if (!popup) return
  popup.querySelectorAll('.mdbc-linked-entry').forEach((node) => node.remove())
  if (entries.length < 2) return
  for (const entry of entries) {
    const child = popup.ownerDocument.createXULElement('menuitem')
    child.classList.add('mdbc-linked-entry')
    child.setAttribute('label', entry.name)
    child.addEventListener('command', () => dispatch(entry))
    popup.appendChild(child)
  }
}

export class UIHelpers {
  /**
   * Register the window-independent menus once per plugin lifetime.
   * Returns the keys Zotero assigned; an empty array after shutdown.
   */
  static registerGlobalUI(): string[] {
    if (!addon.data.alive) return []
    const keys = [UIHelpers.registerWindowMenuItem_Sync(), ...UIHelpers.registerRightClickMenuItem()]
    KeyboardShortcuts.registerShortcuts()
    return keys.filter((key): key is string => key !== false)
  }

  /**
   * Register the troubleshooting menu after a scan that failed or matched nothing.
   * Returns the menu key when this call registered it.
   */
  static ensureTroubleshootMenu(): string | false {
    if (!addon.data.alive || registeredMenus.has('troubleshoot')) return false
    if (DataManager.isClean() && DataManager.numberRecords() > 0 && addon.data.env !== 'development') return false
    return UIHelpers.registerWindowMenuItem_Debug()
  }

  /** Unregister every menu this plugin registered; returns the result per menu. */
  static unregisterGlobalUI(): Record<MenuName, boolean> {
    const results = Object.fromEntries(menuNames.map((name) => [name, false])) as Record<MenuName, boolean>
    for (const [name, key] of registeredMenus) {
      results[name] = Zotero.MenuManager.unregisterMenu(key)
    }
    registeredMenus.clear()
    for (const win of Zotero.getMainWindows()) {
      win.document.querySelectorAll('.mdbc-linked-entry').forEach((node) => node.remove())
    }
    return results
  }

  @trace
  static registerWindowMenuItem_Sync(): string | false {
    return registerMenu('sync', {
      menuID: `${config.addonRef}-tools-menu-sync`,
      pluginID: config.addonID,
      target: 'main/menubar/tools',
      menus: [
        { menuType: 'separator' },
        {
          menuType: 'menuitem',
          l10nID: getLocaleID('menuitem-sync'),
          onCommand: () => {
            void addon.hooks.syncMarkDB()
          },
        },
      ],
    })
  }

  @trace
  static registerWindowMenuItem_Debug(): string | false {
    return registerMenu('troubleshoot', {
      menuID: `${config.addonRef}-tools-menu-troubleshoot`,
      pluginID: config.addonID,
      target: 'main/menubar/tools',
      menus: [
        {
          menuType: 'menuitem',
          l10nID: getLocaleID('menuitem-troubleshoot'),
          onCommand: () => {
            void addon.hooks.syncMarkDBReport()
          },
        },
      ],
    })
  }

  // Single matches use direct actions; multiple matches use submenus populated by onShowing.
  static registerRightClickMenuItem(): (string | false)[] {
    const dispatchOpen = (entry: Entry): void => {
      try {
        const protocol = getParam.mdeditor().value
        switch (protocol) {
          case 'obsidian':
            systemInterface.openObsidianURI(entry)
            break
          case 'logseq':
            systemInterface.openLogseqURI(entry)
            break
          default:
            systemInterface.openFileSystemPath(entry)
            break
        }
      } catch (err) {
        Logger.log('dispatchOpen', `ERROR: ${getErrorMessage(err)}`, false, 'error')
      }
    }

    const dispatchReveal = (entry: Entry): void => {
      try {
        systemInterface.showSelectedItemMarkdownInFilesystem(entry)
      } catch (err) {
        Logger.log('dispatchReveal', `ERROR: ${getErrorMessage(err)}`, false, 'error')
      }
    }

    type Context = _ZoteroTypes.MenuManager.LibraryMenuContext
    const matches = ({ items }: Context): Entry[] =>
      items?.length === 1 && items[0] ? DataManager.getEntryList(items[0].id) : []

    const action = (open: boolean, submenu: boolean) => {
      const name = open ? 'itemOpen' : 'itemReveal'
      const id = open ? 'contextmenuitem-open-default' : 'contextmenuitem-reveal'
      const dispatch = open ? dispatchOpen : dispatchReveal
      const icon = open
        ? `chrome://${config.addonRef}/content/icons/open-note.svg`
        : 'chrome://zotero/skin/16/universal/show-item.svg'
      const show = (_event: Event, ctx: Context) => {
        const entries = matches(ctx)
        ctx.setVisible(submenu ? entries.length > 1 : entries.length === 1)
        if (!submenu) return
        populateLinkedNotes(ctx.menuElem, entries, (entry) => {
          if (addon.data.alive) dispatch(entry)
        })
      }
      const common = { icon, l10nID: getLocaleID(id), onShowing: show }
      return registerMenu(submenu ? (open ? 'itemOpenSubmenu' : 'itemRevealSubmenu') : name, {
        menuID: config.addonID + '-itemmenu-' + (open ? 'open' : 'reveal') + (submenu ? '-submenu' : ''),
        pluginID: config.addonID,
        target: 'main/library/item',
        menus: [
          submenu
            ? { ...common, menuType: 'submenu', menus: [] }
            : {
                ...common,
                menuType: 'menuitem',
                onCommand: (_event: Event, ctx: Context) => {
                  const entries = matches(ctx)
                  if (addon.data.alive && entries.length === 1 && entries[0]) dispatch(entries[0])
                },
              },
        ],
      })
    }
    return [action(true, false), action(false, false), action(true, true), action(false, true)]
  }
}

export class prefHelpers {
  @trace
  static async chooseVaultFolder(owner: Window) {
    const vaultpath = await new ztoolkit.FilePicker(
      'Select Folder containing MD reading notes',
      'folder',
      undefined,
      undefined,
      owner,
    ).open()

    try {
      if (!addon.data.alive) return
      if (!vaultpath) throw new Error('No folder selected')

      const vaultpathObj = Zotero.File.pathToFile(vaultpath)
      vaultpathObj.normalize()

      if (
        vaultpath !== '' &&
        vaultpath !== undefined &&
        vaultpath != null &&
        vaultpathObj.exists() &&
        vaultpathObj.isDirectory()
      ) {
        setPref('sourcedir', vaultpath)
      }
    } catch (err) {
      Logger.log('chooseVaultFolder', `ERROR chooseVaultFolder :: ${getErrorMessage(err)}`, false, 'warn')
    }
  }

  static isValidRegExp(str: string): boolean {
    try {
      new RegExp(str)
      return true
    } catch (err) {
      Logger.log('isValidRegExp', `ERROR: RegExp is not valid:: >> ${str} <<.`, false, 'warn')
      return false
    }
  }

  static checkMetadataFormat(metadatakeyword: string): boolean {
    if (typeof metadatakeyword === 'string' && metadatakeyword.length > 0) {
      const found: string[] = []
      const notallowed = [
        "'",
        '"',
        ':',
        '\n',
        '/',
        '\\',
        '?',
        '*',
        '|',
        '>',
        '<',
        ',',
        ';',
        '=',
        '`',
        '~',
        '!',
        '#',
        '$',
        '%',
        '^',
        '&',
        '(',
        ')',
        '[',
        ']',
        '{',
        '}',
        ' ',
      ]
      for (const char of notallowed) {
        if (metadatakeyword.includes(char)) {
          found.push(char)
        }
      }
      if (found.length > 0) {
        Logger.log('checkMetadataFormat', `ERROR: metadata id cannot contain: ${found.join(' or ')}.`, false, 'warn')
        return false
      } else {
        return true
      }
    } else {
      return true
    }
  }

  static checkTagStr(tagstr: string): boolean {
    if (typeof tagstr === 'string' && tagstr.length > 0) {
      const found: string[] = []
      // '/' and '#' are allowed in tag strings.
      const notallowed = [
        "'",
        '"',
        ':',
        '\n',
        '\\',
        '?',
        '*',
        '|',
        '>',
        '<',
        ',',
        ';',
        '=',
        '`',
        '~',
        '!',
        '$',
        '%',
        '^',
        '&',
        '(',
        ')',
        '[',
        ']',
        '{',
        '}',
        ' ',
      ]
      for (const char of notallowed) {
        if (tagstr.includes(char)) {
          found.push(char)
        }
      }
      if (found.length > 0) {
        Logger.log('checkTagStr', `ERROR: TagStr cannot contain: ${found.join(' or ')}.`, false, 'warn')
        return false
      } else {
        return true
      }
    } else {
      return true
    }
  }
}

export class Registrar {
  @trace
  static registerPrefs() {
    return Zotero.PreferencePanes.register({
      scripts: [rootURI + 'content/scripts/preferences.js'],
      pluginID: addon.data.config.addonID,
      src: rootURI + 'content/preferences.xhtml',
      label: getString('prefs-title'),
      image: `chrome://${addon.data.config.addonRef}/content/icons/favicon.png`,
    })
  }
}

export class KeyboardShortcuts {
  private static binding = ''
  private static readonly listener = new ShortcutListener(
    () => (addon.data.alive ? this.binding : ''),
    (ids) => this.openSelectedItemNote(ids),
  )

  static registerShortcuts() {
    this.binding = getPref('shortcutOpenNote')?.trim() ?? ''
    ztoolkit.Keyboard.unregister(this.listener.handle)
    if (this.binding) ztoolkit.Keyboard.register(this.listener.handle)
  }

  static attach(win: Window) {
    this.listener.attach(win)
  }

  static detach(win: Window) {
    this.listener.detach(win)
  }

  static shutdown() {
    this.listener.shutdown()
    ztoolkit.Keyboard.unregister(this.listener.handle)
    this.binding = ''
  }

  @trace
  static openSelectedItemNote(selectedItemIds: number[]) {
    try {
      if (selectedItemIds.length === 0) {
        Notifier.notify({
          title: 'No Selection',
          body: 'No Zotero item is selected.',
          type: 'warn',
        })
        return
      }

      if (selectedItemIds.length > 1) {
        Notifier.notify({
          title: 'Multiple Selection',
          body: 'Please select only one item to open its linked note.',
          type: 'warn',
        })
        return
      }

      const itemId = selectedItemIds[0]
      if (itemId === undefined) return

      if (!DataManager.checkForZotId(itemId)) {
        Notifier.notify({
          title: 'No Linked Note',
          body: 'No markdown note is linked to this Zotero item.',
          type: 'warn',
        })
        return
      }

      const entryList: Entry[] = DataManager.getEntryList(itemId)

      if (entryList.length === 0) {
        Notifier.notify({
          title: 'No Linked Note',
          body: 'No markdown note is linked to this Zotero item.',
          type: 'warn',
        })
        return
      }

      const entry = entryList[0]
      if (entry === undefined) return
      const protocol = getParam.mdeditor().value

      switch (protocol) {
        case 'obsidian':
          systemInterface.openObsidianURI(entry)
          break
        case 'logseq':
          systemInterface.openLogseqURI(entry)
          break
        case 'system':
          systemInterface.openFileSystemPath(entry)
          break
        default:
          systemInterface.openFileSystemPath(entry)
          break
      }

      if (entryList.length > 1) {
        Notifier.notify({
          title: 'Multiple Notes',
          body: `Opening first of ${entryList.length} linked notes. Use context menu for others.`,
          type: 'info',
        })
      }
    } catch (err) {
      Logger.log('openSelectedItemNote', `ERROR: ${getErrorMessage(err)}`, false, 'error')
      Notifier.notify({
        title: 'Error',
        body: `Failed to open linked note: ${getErrorMessage(err)}`,
        type: 'error',
      })
    }
  }
}
