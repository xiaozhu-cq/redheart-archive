const SVG_ATTRS =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

const ICONS = {
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.34 5.66"/><path d="M20 4v7h-7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.4 4.4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.4 4.4L19 7.4"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  sparkles:
    '<path d="m12 3 1.7 4.9L18.5 9.6l-4.8 1.7L12 16.2l-1.7-4.9L5.5 9.6l4.8-1.7L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/><path d="m5 15 .5 1.5L7 17l-1.5.5L5 19l-.5-1.5L3 17l1.5-.5L5 15Z"/>',
  heart:
    '<path d="M12 20.3C6.7 16.8 3.2 13.7 3.2 9.6 3.2 7 5.2 5 7.9 5c1.7 0 3.2.8 4.1 2.2C12.9 5.8 14.4 5 16.1 5c2.7 0 4.7 2 4.7 4.6 0 4.1-3.5 7.2-8.8 10.7Z" fill="currentColor" stroke="none"/>',
  heartLine:
    '<path d="M12 20.3C6.7 16.8 3.2 13.7 3.2 9.6 3.2 7 5.2 5 7.9 5c1.7 0 3.2.8 4.1 2.2C12.9 5.8 14.4 5 16.1 5c2.7 0 4.7 2 4.7 4.6 0 4.1-3.5 7.2-8.8 10.7Z"/>',
  shield:
    '<path d="M12 3 5 6v5.2c0 4.4 2.8 7.8 7 9.6 4.2-1.8 7-5.2 7-9.6V6l-7-3Z"/><path d="m9 12 2.1 2.1L15.4 9.8"/>',
  lock:
    '<rect x="5" y="10.2" width="14" height="10" rx="2.6"/><path d="M8.2 10.2V7a3.8 3.8 0 0 1 7.6 0v3.2"/><path d="M12 14.6v1.8"/>',
  external:
    '<path d="M14 4h6v6M20 4 10.5 13.5M18 14.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4.5"/>',
  music:
    '<path d="M9 18V5.2L20 3v12.8"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="15.8" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.2M12 7.6v.2"/>',
  alert:
    '<path d="M12 4.2 3.7 18.8h16.6L12 4.2Z"/><path d="M12 9.4v4.4M12 16.7v.2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2 2M13 10l2 2"/>',
  logout:
    '<path d="M9.5 21H5a1.8 1.8 0 0 1-1.8-1.8V4.8A1.8 1.8 0 0 1 5 3h4.5"/><path d="m16 17 5-5-5-5M21 12H9.5"/>',
  rotateCcw: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v5h5"/>',
  list: '<path d="M8.5 6h11M8.5 12h11M8.5 18h11"/><path d="M4.2 6h.01M4.2 12h.01M4.2 18h.01" stroke-width="2.6"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21"/>',
  headphones:
    '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13.6" width="4.2" height="6.4" rx="1.7"/><rect x="16.8" y="13.6" width="4.2" height="6.4" rx="1.7"/>',
  wand: '<path d="m5 19 9.2-9.2M13.2 4.8l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1 1-2.4ZM18.4 14.4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6.6-1.5Z"/>',
  playlist:
    '<path d="M4 6.5h11M4 11h8M4 15.5h6"/><path d="M16 8.5v7.2a2.3 2.3 0 1 1-1.5-2.1"/><path d="M16 10.5 20 9"/>',
};

export function icon(name, className = '') {
  return `<svg ${SVG_ATTRS}${className ? ` class="${className}"` : ''}>${ICONS[name] || ''}</svg>`;
}

export function logoMark(className = '') {
  return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"${className ? ` class="${className}"` : ''}>
    <circle cx="32" cy="32" r="30" fill="#1B1714"/>
    <circle cx="32" cy="32" r="23" stroke="#F3EDE2" stroke-opacity=".18"/>
    <circle cx="32" cy="32" r="18" stroke="#F3EDE2" stroke-opacity=".14"/>
    <circle cx="32" cy="32" r="13" stroke="#F3EDE2" stroke-opacity=".1"/>
    <path d="M32 43.5c-6.2-4.1-10.7-7.8-10.7-12.7 0-3.2 2.4-5.6 5.5-5.6 2 0 3.9.9 5.2 2.7 1.3-1.8 3.2-2.7 5.2-2.7 3.1 0 5.5 2.4 5.5 5.6 0 4.9-4.5 8.6-10.7 12.7Z" fill="#D42A1F"/>
  </svg>`;
}

export function heartMini() {
  return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20.3C6.7 16.8 3.2 13.7 3.2 9.6 3.2 7 5.2 5 7.9 5c1.7 0 3.2.8 4.1 2.2C12.9 5.8 14.4 5 16.1 5c2.7 0 4.7 2 4.7 4.6 0 4.1-3.5 7.2-8.8 10.7Z" fill="currentColor"/></svg>`;
}

export default { icon, logoMark, heartMini };