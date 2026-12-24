import { DataManager } from './dataGlobals'
import { getErrorMessage, Logger } from './modules/mdbcLogger'
import { ScanMarkdownFiles } from './modules/mdbcScan'
import { wrappers } from './modules/mdbcStartupHelpers'
import { KeyboardShortcuts, Registrar, systemInterface, UIHelpers } from './modules/mdbcUX'
import { registerPrefsScripts, unregisterPrefsScripts } from './modules/preferenceScript'
import { initLocale } from './utils/locale'

let startup: Promise<void> | undefined

function onStartup() {
  return (startup ??= initialize())
}

async function initialize() {
  await Promise.all([Zotero.initializationPromise, Zotero.unlockPromise, Zotero.uiReadyPromise])
  if (!addon.data.alive) return
  initLocale()
  wrappers.startupVersionCheck()
  await Registrar.registerPrefs()
  if (!addon.data.alive) return
  for (const win of Zotero.getMainWindows()) onMainWindowLoad(win)
  UIHelpers.registerGlobalUI()
  await syncMarkDB()
  if (addon.data.alive) addon.data.initialized = true
}

function onMainWindowLoad(win: _ZoteroTypes.MainWindow) {
  if (!addon.data.alive) return
  win.MozXULElement.insertFTLIfNeeded(addon.data.config.addonRef + '-addon.ftl')
  KeyboardShortcuts.attach(win)
}

async function syncMarkDB(): Promise<void> {
  try {
    await ScanMarkdownFiles.syncWrapper()
  } catch (err) {
    Logger.log('syncMarkDB', getErrorMessage(err), true, 'error')
  }
}

function syncMarkDBReport() {
  void ScanMarkdownFiles.syncWrapper(true).catch((err: unknown) =>
    Logger.log('syncMarkDBReport', getErrorMessage(err), true, 'error'),
  )
}

function syncMarkDBSaveDebug() {
  void ScanMarkdownFiles.syncWrapper(false, true).catch((err: unknown) =>
    Logger.log('syncMarkDBSaveDebug', getErrorMessage(err), true, 'error'),
  )
}

function saveLogs(data: string) {
  systemInterface
    .dumpDebuggingLog(data)
    .then(() => {
      Logger.log('saveDebuggingLog', 'finished', true, 'info')
    })
    .catch((err) => {
      Logger.log('saveDebuggingLog', `ERROR :: ${err}`, true, 'error')
    })
}

function saveJsonFile(data: string, title: string, filename: string) {
  systemInterface
    .dumpJsonFile(data, title, filename)
    .then(() => {
      Logger.log('dumpJsonFile', 'finished', true, 'info')
    })
    .catch((err) => {
      Logger.log('dumpJsonFile', `ERROR :: ${err}`, true, 'error')
    })
}

function Data() {
  return DataManager.data()
}
function DataZotIds() {
  return DataManager.zotIds()
}
function DataStore() {
  return DataManager.dump()
}
async function Logs() {
  return await Logger.dump()
}

function onMainWindowUnload(win: Window): void {
  KeyboardShortcuts.detach(win)
}

function onShutdown(): void {
  // Mark the instance stopped first so scans or a report still pending register nothing afterwards.
  addon.data.alive = false
  addon.data.initialized = false
  unregisterPrefsScripts()
  KeyboardShortcuts.shutdown()
  UIHelpers.unregisterGlobalUI()
  ztoolkit.unregisterAll()
  addon.data.dialog?.window?.close()
  // @ts-expect-error -- Zotero's type omits dynamic addon instance properties
  delete Zotero[addon.data.config.addonInstance]
}

function onPrefsEvent(type: 'load', data: { window: Window }) {
  if (type === 'load' && addon.data.alive) registerPrefsScripts(data.window)
}

function registerGlobalUI(): string[] {
  return UIHelpers.registerGlobalUI()
}

function unregisterGlobalUI() {
  return UIHelpers.unregisterGlobalUI()
}

function ensureTroubleshootMenu(): string | false {
  return UIHelpers.ensureTroubleshootMenu()
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
  syncMarkDB,
  syncMarkDBReport,
  syncMarkDBSaveDebug,
  registerGlobalUI,
  unregisterGlobalUI,
  ensureTroubleshootMenu,
  Logs,
  DataStore,
  Data,
  DataZotIds,
  saveLogs,
  saveJsonFile,
}
