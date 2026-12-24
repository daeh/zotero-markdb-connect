/* eslint-disable no-undef */

/**
 * Adapted from Zotero's Make It Red example and Zotero 7 developer documentation:
 * https://github.com/zotero/make-it-red
 * https://www.zotero.org/support/dev/zotero_7_for_developers
 */

var chromeHandle

function install(data, reason) {}

async function startup({ rootURI }, reason) {
  await Zotero.initializationPromise

  var aomStartup = Components.classes['@mozilla.org/addons/addon-manager-startup;1'].getService(
    Components.interfaces.amIAddonManagerStartup,
  )
  var manifestURI = Services.io.newURI(rootURI + 'manifest.json')
  chromeHandle = aomStartup.registerChrome(manifestURI, [['content', '__addonRef__', rootURI + 'content/']])

  // `_globalThis` is the plugin sandbox's global root. Its properties are
  // available throughout plugin code; see `src/index.ts`.
  const ctx = {
    rootURI,
  }
  ctx._globalThis = ctx

  try {
    Services.scriptloader.loadSubScriptWithOptions(`${rootURI}content/scripts/__addonRef__.js`, {
      target: ctx,
      allowUnsafeURL: true,
      ignoreCache: true,
    })
    await Zotero.__addonInstance__.hooks.onStartup()
  } catch (error) {
    shutdown()
    throw error
  }
}

async function onMainWindowLoad({ window }, reason) {
  await Zotero.__addonInstance__?.hooks.onMainWindowLoad(window)
}

async function onMainWindowUnload({ window }, reason) {
  await Zotero.__addonInstance__?.hooks.onMainWindowUnload(window)
}

function shutdown(data, reason) {
  if (reason === APP_SHUTDOWN) return
  try {
    Zotero.__addonInstance__?.hooks.onShutdown()
  } finally {
    chromeHandle?.destruct()
    chromeHandle = null
  }
}

function uninstall(data, reason) {}
