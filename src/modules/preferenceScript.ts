import { KeyModifier } from 'zotero-plugin-toolkit'

import { config } from '../../package.json'
import { getPref, setPref } from '../utils/prefs'
import { shortcutKey, usableKey } from '../utils/shortcut'

import { KeyboardShortcuts, prefHelpers } from './mdbcUX'

const panes = new Map<Window, AbortController>()
const paneID = `zotero-prefpane-${config.addonRef}`

export function unregisterPrefsScripts() {
  for (const controller of panes.values()) controller.abort()
  panes.clear()
}

export function registerPrefsScripts(win: Window) {
  const doc = win.document
  panes.get(win)?.abort()
  const view = doc.defaultView
  if (!view) return
  const controller = new view.AbortController()
  panes.set(win, controller)
  const { signal } = controller
  const dispose = () => {
    controller.abort()
    panes.delete(win)
  }
  win.addEventListener('unload', dispose, { once: true, signal })

  // Zotero executes scripts before inserting the pane, then dispatches a
  // non-bubbling load on each top-level element of the fragment.
  const onLoad = (event: Event) => {
    const root = doc.getElementById(paneID)
    if (!root || event.target !== root) return
    doc.removeEventListener('load', onLoad, true)
    root.addEventListener('unload', dispose, { once: true, signal })
    const button = (id: string, action: () => void) =>
      doc.getElementById(`${paneID}-${id}`)?.addEventListener('command', action, { signal })

    button('choose', () => {
      void prefHelpers.chooseVaultFolder(win)
    })
    button('rundebug-button', () => {
      addon.hooks.syncMarkDBSaveDebug()
    })
    button('gitissue-button', () =>
      Zotero.launchURL(
        'https://github.com/daeh/zotero-markdb-connect/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc',
      ),
    )

    for (const group of root.querySelectorAll('radiogroup')) {
      const radios = group.querySelectorAll('radio.mdbc-pref-radio-main')
      const update = (selected: Element) => {
        for (const radio of radios) {
          const options = doc.getElementById(radio.id + '-options')
          if (options) options.style.opacity = radio === selected ? '1' : '0.3'
        }
      }
      for (const radio of radios) {
        radio.addEventListener('command', () => update(radio), { signal })
        if (radio.hasAttribute('selected') || radio.getAttribute('value') === Reflect.get(group, 'value')) update(radio)
      }
    }

    for (const input of root.querySelectorAll<HTMLInputElement>('input[preference]')) {
      const pref = input.getAttribute('preference')?.split('.').at(-1)
      input.addEventListener(
        'change',
        () => {
          switch (pref) {
            case 'yamlkeyword':
              prefHelpers.checkMetadataFormat(input.value)
              break
            case 'tagstr':
              prefHelpers.checkTagStr(input.value)
              break
            case 'filepattern':
            case 'citekeypattern':
            case 'zotkeyregexp':
              prefHelpers.isValidRegExp(input.value)
              break
          }
        },
        { signal },
      )
    }

    const record = doc.getElementById(paneID + '-shortcutOpenNote-btn')
    if (!record) return
    const refresh = () => {
      const shortcut = getPref('shortcutOpenNote')
      // Toolkit localizes explicit modifiers, but leaves the portable "accel" token as-is.
      const display = shortcut?.replace(/\baccel\b/g, Zotero.isMac ? 'meta' : 'control')
      record.setAttribute('label', display ? new KeyModifier(display).getLocalized() : '[Click to record]')
    }
    let recording: AbortController | undefined
    const finish = (value?: string) => {
      recording?.abort()
      recording = undefined
      if (value !== undefined) {
        setPref('shortcutOpenNote', value)
        KeyboardShortcuts.registerShortcuts()
      }
      refresh()
    }
    signal.addEventListener('abort', () => recording?.abort(), { once: true })
    button('shortcutOpenNote-btn', () => {
      recording?.abort()
      recording = new view.AbortController()
      const options = { capture: true, signal: recording.signal }
      record.setAttribute('label', '[Press keys...]')
      win.addEventListener('blur', () => finish(), options)
      win.addEventListener(
        'keydown',
        (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') return finish()
          if (!usableKey(event, Zotero.isMac, false)) return
          const shortcut = new KeyModifier(event)
          shortcut.key = shortcutKey(event)
          finish(shortcut.getRaw())
        },
        options,
      )
    })
    button('shortcutOpenNote-clear', () => finish(''))
    refresh()
  }
  doc.addEventListener('load', onLoad, { capture: true, signal })
}
