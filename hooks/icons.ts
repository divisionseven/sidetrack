// One set of line icons, 16 units square, 1.5 stroke. Drawn as pictures, so they can't take the
// theme's text color: MID clears 3:1 on dark and light alike.
export const MID = '#7a7f89'

const PATHS = {
  right: '<path d="M6 4l4 4-4 4"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  branch: '<circle cx="4.5" cy="3.75" r="1.75"/><circle cx="4.5" cy="12.25" r="1.75"/><circle cx="11.5" cy="5.25" r="1.75"/><path d="M4.5 5.5v5M11.5 7c0 2.5-3 2.5-5 3.2"/>',
  cloud: '<path d="M4.6 12.5a2.9 2.9 0 01-.3-5.8 3.9 3.9 0 017.5.9 2.5 2.5 0 01-.3 4.9z"/>',
  folder: '<path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1v5.5c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z"/>',
  stash: '<path d="M2.500 3.500h11v3h-11zM3.500 6.500v5c0 .6.4 1 1 1h7c.6 0 1-.4 1-1v-5M6.500 9h3"/>',
  sync: '<path d="M13 6.5A5.2 5.2 0 003.6 5M3 9.5A5.2 5.2 0 0012.400 11"/><path d="M3.300 2.300V5.200H6.200M12.700 13.700V10.800H9.800"/>',
  push: '<path d="M8 12.800V3.500M4.200 7.200L8 3.400l3.800 3.800"/>',
  pull: '<path d="M8 3.200v9.300M4.200 8.800L8 12.600l3.800-3.800"/>',
  spark: '<path d="M8 2.600c.5 3.300 2.100 4.900 5.400 5.400-3.300.5-4.900 2.100-5.400 5.400-.5-3.300-2.100-4.900-5.400-5.400 3.300-.5 4.900-2.100 5.400-5.400z"/>',
  copy: '<rect x="5.800" y="5.800" width="7.400" height="7.400" rx="1.700"/><path d="M10.200 3.300V3.200c0-.5-.4-.9-.9-.9H4c-.9 0-1.700.8-1.700 1.700v5.300c0 .5.4.9.9.9h.1"/>',
  plus: '<path d="M8 3.500v9M3.500 8h9"/>',
  minus: '<path d="M3.500 8h9"/>',
  undo: '<path d="M5.500 3L2.800 5.700l2.700 2.700"/><path d="M3 5.700h6.200a3.600 3.600 0 010 7.200H6"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="3.500" cy="8" r="1.200"/><circle cx="8" cy="8" r="1.200"/><circle cx="12.500" cy="8" r="1.200"/></g>',
  search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.300 3.300"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  trash: '<path d="M3 4.500h10M6.300 4.500V3.200h3.400v1.300M4.300 4.500l.6 8.300h6.200l.6-8.300M6.800 7v3.500M9.200 7v3.500"/>',
  commit: '<circle cx="8" cy="8" r="2.500"/>',
  alert: '<circle cx="8" cy="8" r="5.500"/><path d="M8 5.300v3.200M8 10.700v.1"/>',
  blank: '',
  check: '<path d="M3.500 8.500l3 3 6-7"/>',
} as const
export type IconName = keyof typeof PATHS

// Centered in a space of its own, so the picture sets the row's height and nothing has to pad it.
export const iconSvg = (name: IconName, width: number, height: number, color: string = MID) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${8 - width / 2} ${8 - height / 2} ${width} ${height}" color="${color}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`

export const spinnerSvg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${8 - width / 2} ${8 - height / 2} ${width} ${height}" fill="none" stroke="${MID}" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="8" r="5.500" opacity=".28"/><path d="M8 2.500a5.500 5.500 0 015.500 5.500"><animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="0.7s" repeatCount="indefinite"/></path></svg>`

// The terminal draws no pictures.
export const GLYPHS: Record<IconName, string> = {
  right: '▸', down: '▾', branch: '⎇', cloud: '☁', folder: '▣', stash: '▤', push: '↑', pull: '↓', spark: '✦', copy: '⧉', sync: '↻', plus: '+', minus: '−',
  undo: '↶', more: '⋯', search: '⌕', close: '×', check: '✓', blank: ' ', trash: '⌫', alert: '!', commit: '●',
}

// Drawn in pictures and see-through fills, so these have to hold on light and dark.
export const RED = '#e5534f'
export const AMBER = '#bd7f12'
// A status letter is text, so it takes the theme's own colors.
const INKS = { A: 'success', U: 'success', D: 'error', '!': 'error', R: 'merged', C: 'merged' } as const
export const inkOf = (badge: string) => (badge in INKS ? INKS[badge as keyof typeof INKS] : 'warning')
export const letterOf = (badge: string) => (badge === 'U' ? 'A' : badge)
