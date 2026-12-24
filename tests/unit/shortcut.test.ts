import assert from 'node:assert/strict'
import { test } from 'node:test'

import { shortcutKey, shortcutSelection, usableKey } from '../../src/utils/shortcut.ts'

const chord = {
  key: 'P',
  code: 'KeyP',
  ctrlKey: true,
  metaKey: false,
  shiftKey: true,
  altKey: false,
  repeat: false,
  isComposing: false,
  getModifierState: () => false,
}

void test('the default shortcut follows the displayed letter on alternative layouts', () => {
  const dvorak = { ...chord, code: 'KeyR' }
  assert.equal(shortcutKey(dvorak), 'p')
  assert.ok(usableKey(dvorak, false, true))
  assert.ok(usableKey({ ...dvorak, ctrlKey: false, metaKey: true }, true, true))
  assert.equal(shortcutKey({ key: '!', code: 'Digit1' }), '1')
  assert.equal(shortcutKey({ key: 'π', code: 'KeyP' }), 'p')
  assert.equal(shortcutKey({ key: 'F12', code: 'F12' }), 'F12')
})

void test('typing, native commands, IME, repeats and standalone modifiers are protected', () => {
  for (const changes of [
    { ctrlKey: false },
    { repeat: true },
    { isComposing: true },
    { key: 'Control', code: 'ControlLeft' },
    { key: 'a', code: 'KeyQ', shiftKey: false },
    { key: 'c' },
    { key: 'v' },
    { key: 'ArrowLeft' },
    { key: 'b' },
    { key: 'Delete' },
    { key: 'Backspace' },
    { key: 'x' },
    { getModifierState: () => true },
  ])
    assert.equal(usableKey({ ...chord, ...changes }, false, true), false, JSON.stringify(changes))
  assert.equal(usableKey({ ...chord, key: 'a', code: 'KeyQ', shiftKey: false }, false, false), false)
  assert.equal(usableKey({ ...chord, key: 'b' }, false, false), true)
})

void test('Option is usable outside typing and for non-printing shortcuts in a note', () => {
  const option = { ...chord, shiftKey: false, ctrlKey: false, altKey: true, getModifierState: () => true }
  for (const key of ['π', 'Dead']) {
    const event = { ...option, key }
    assert.equal(usableKey(event, true, true), false)
    assert.equal(usableKey(event, true, false), true)
  }
  assert.equal(usableKey({ ...option, key: 'F12', code: 'F12' }, true, true), true)
})

void test('the focused side pane or reader frame wins over the current tab', () => {
  const unrelated = () => assert.fail('consulted another selection')
  assert.deepEqual(shortcutSelection({ _item: { id: 8, parentItemID: 7 } }, unrelated, unrelated), [7])
  assert.deepEqual(shortcutSelection({ _item: { id: 8, parentItemID: false } }, unrelated, unrelated), [8])
  assert.deepEqual(shortcutSelection({}, unrelated, unrelated), [])
})

void test('a moved tab uses its current window and a missing reader never uses library selection', () => {
  const first = {
    Zotero_Tabs: { selectedID: 'library', selectedType: 'library' },
    ZoteroPane: { getSelectedItems: () => [{ id: 5, parentItemID: 4 }, { id: 7 }] },
  }
  const second = {
    Zotero_Tabs: { selectedID: 'new-reader', selectedType: 'reader' },
    ZoteroPane: { getSelectedItems: () => [{ id: 9, parentItemID: 8 }] },
  }
  let owner = first
  const select = () =>
    shortcutSelection(
      undefined,
      () => owner,
      (id) => (id === 'new-reader' ? { _item: { id: 13, parentItemID: 12 } } : undefined),
    )
  assert.deepEqual(select(), [5, 7])
  owner = second
  assert.deepEqual(select(), [12])
  second.Zotero_Tabs.selectedID = 'closing'
  assert.deepEqual(select(), [])
  second.Zotero_Tabs.selectedType = 'note'
  assert.deepEqual(select(), [8])
  second.Zotero_Tabs.selectedType = 'unknown'
  assert.deepEqual(select(), [])
  assert.deepEqual(
    shortcutSelection(
      undefined,
      () => undefined,
      () => undefined,
    ),
    [],
  )
})

void test('Select All and clipboard guards use the same fallback as matching on non-Latin layouts', () => {
  for (const mac of [false, true]) {
    const accel = { ...chord, ctrlKey: !mac, metaKey: mac, shiftKey: false }
    for (const key of ['ф', 'α']) {
      const event = { ...accel, key, code: 'KeyA' }
      assert.equal(usableKey(event, mac, false), false)
      assert.equal(usableKey(event, mac, true), false)
    }
    for (const event of [
      { key: 'с', code: 'KeyC' },
      { key: 'м', code: 'KeyV' },
    ]) {
      assert.equal(usableKey({ ...accel, ...event }, mac, true), false)
      assert.equal(usableKey({ ...accel, ...event }, mac, false), true)
    }
    assert.equal(usableKey({ ...accel, key: 'q', code: 'KeyA' }, mac, false), true)
  }
})

void test('Space has a serializable name and remains reserved for editing', () => {
  const event = { ...chord, key: ' ', code: 'Space' }
  assert.equal(shortcutKey(event), 'Space')
  assert.equal(usableKey(event, false, false), true)
  assert.equal(usableKey(event, false, true), false)
})
