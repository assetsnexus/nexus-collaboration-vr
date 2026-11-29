import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NEXUS_3D_THEMES, resolve3DTheme, theme3DName } from './scene-theme.ts'

test('dark and light presets are distinct', () => {
  assert.notEqual(NEXUS_3D_THEMES.dark.background, NEXUS_3D_THEMES.light.background)
  assert.notEqual(NEXUS_3D_THEMES.dark.gridMajor, NEXUS_3D_THEMES.light.gridMajor)
})

test('resolve3DTheme defaults to dark and passes custom objects through', () => {
  assert.equal(resolve3DTheme().name, 'dark')
  assert.equal(resolve3DTheme('light').name, 'light')
  const custom = { ...NEXUS_3D_THEMES.dark, background: 0x000000 }
  assert.equal(resolve3DTheme(custom), custom)
  assert.equal(theme3DName(custom), 'dark')
})
