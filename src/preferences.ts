import type Addon from './addon'

// This bundle runs in Zotero’s preferences window. All state lives in the plugin sandbox.
declare const Zotero: { MDBC?: Addon }
void Zotero.MDBC?.hooks.onPrefsEvent('load', { window: globalThis.window })
