/**
 * 3D scene theme presets shared by the solo avatar, room, and cluster stages.
 *
 * The scene is WebGL, so it cannot read CSS variables directly. Each preset
 * names the background, grid, and light values; hosts pass a preset name (or a
 * custom object) and can switch at runtime via `setTheme`.
 */

export type Nexus3DThemeName = 'dark' | 'light'

export type Nexus3DTheme = {
  name: Nexus3DThemeName
  /** Clear colour behind the stage. */
  background: number
  /** Grid helper centre / edge colours. */
  gridMajor: number
  gridMinor: number
  /** Key (directional) light. */
  keyColor: number
  keyIntensity: number
  /** Flat ambient fill. */
  ambientColor: number
  ambientIntensity: number
  /** Hemisphere sky/ground fill (room + companion scene). */
  hemiSky: number
  hemiGround: number
  hemiIntensity: number
}

export const NEXUS_3D_THEMES: Record<Nexus3DThemeName, Nexus3DTheme> = {
  dark: {
    name: 'dark',
    background: 0x12171c,
    gridMajor: 0x2a333d,
    gridMinor: 0x1a222a,
    keyColor: 0xffffff,
    keyIntensity: 1.1,
    ambientColor: 0xffffff,
    ambientIntensity: 0.45,
    hemiSky: 0xd9ebff,
    hemiGround: 0x10151c,
    hemiIntensity: 0.55,
  },
  light: {
    name: 'light',
    background: 0xf6f8fb,
    gridMajor: 0xc3cdd8,
    gridMinor: 0xdbe2ea,
    keyColor: 0xffffff,
    keyIntensity: 1.05,
    ambientColor: 0xffffff,
    ambientIntensity: 0.7,
    hemiSky: 0xffffff,
    hemiGround: 0xdbe2ea,
    hemiIntensity: 0.5,
  },
}

/** Resolve a preset name, a custom theme, or nothing (dark default). */
export function resolve3DTheme(
  value?: Nexus3DThemeName | Nexus3DTheme | null,
): Nexus3DTheme {
  if (!value) return NEXUS_3D_THEMES.dark
  if (typeof value === 'string') return NEXUS_3D_THEMES[value] ?? NEXUS_3D_THEMES.dark
  return value
}

/** The preset name for a resolved theme (for hosts that store only a name). */
export function theme3DName(value?: Nexus3DThemeName | Nexus3DTheme | null): Nexus3DThemeName {
  return resolve3DTheme(value).name
}
