/*
 * Line icons, all drawn the same way (2px strokes on a 24 grid) so they follow the text color.
 * Shared by the inspector and the debugger (debug.js), which stands alone: this file imports nothing.
 */
export const ICON_PATHS = {
  link: ['M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7', 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
  /* Add to AI: a spark (the usual sign for AI) with a small plus. */
  ai: ['M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z', 'M19 15v5', 'M16.5 17.5h5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  /* A tool's screen (MCP Apps): a window with its title bar. */
  screen: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M3 9h18', 'M6 7h.01', 'M8.5 7h.01'],
  /* A flask for the inspector link (open it and try), a plug with a spark for the connect link (on badges) and for connecting. */
  flask: ['M9 3h6', 'M10 3v6l-5.2 9a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9V3', 'M7.5 15h9'],
  plug: ['M9 2v5', 'M15 2v5', 'M6 7h12v4a6 6 0 0 1-12 0V7z', 'M12 17v5', 'M12.8 8.6l-2.2 2.9h2.8l-2.2 2.9'],
  /* Opens somewhere else: an arrow leaving a box. */
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M16 5V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  /* Share: a box with an arrow going up out of it, as phones draw it. */
  share: ['M12 15V3', 'M8 7l4-4 4 4', 'M8 11H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-2'],
  /* A QR card: three finder squares and a few modules. */
  qr: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h2.5v2.5H14z', 'M20 14v.5', 'M14 20h.5', 'M18.5 18.5H20V20h-1.5z'],
  /* Edit words: a pencil. Download: an arrow into a tray, as phones draw it. */
  pencil: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  /* A secret field: show it, hide it again, and the i that says how long it is kept. */
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5'],
  eyeOff: [
    'M4 4l16 16',
    'M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4',
    'M6.3 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 3.6-.8',
    'M10.2 10.3a2.5 2.5 0 0 0 3.5 3.5',
  ],
  /* A globe: an AI app's website. */
  globe: [
    'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17',
    'M3.5 12h17',
    'M12 3.5c2.6 2.4 3.6 5.2 3.6 8.5s-1 6.1-3.6 8.5c-2.6-2.4-3.6-5.2-3.6-8.5s1-6.1 3.6-8.5',
  ],
  /*
   * A server's source repository: the mark of its code host (GitHub, GitLab), else code. The two marks are Lucide's line drawings
   * (ISC License, Copyright (c) Lucide Contributors), so they sit with the rest.
   */
  code: ['M8.5 7L3.5 12l5 5', 'M15.5 7l5 5-5 5'],
  github: [
    'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4',
    'M9 18c-4.51 2-5-2-7-2',
  ],
  gitlab: [
    'M22 13.29l-3.33-10a.42.42 0 0 0-.14-.18.38.38 0 0 0-.22-.11.39.39 0 0 0-.23.07.42.42 0 0 0-.14.18l-2.26 6.67H8.32L6.1 3.26a.42.42 0 0 0-.1-.18.38.38 0 0 0-.26-.08.39.39 0 0 0-.23.07.42.42 0 0 0-.14.18L2 13.29a.74.74 0 0 0 .27.83L12 21l9.69-6.88a.71.71 0 0 0 .31-.83z',
  ],
  info: ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17', 'M12 11v5.5', 'M12 7.6v.4'],
  /* The debugger's marks: a cross for a failure, a dot for what was expected along the way, a dashed ring for a step not reached. */
  cross: ['M7 7l10 10', 'M17 7L7 17'],
  dot: ['M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4'],
  ring: ['M12 4a8 8 0 0 1 3 .6', 'M19.4 9a8 8 0 0 1 0 6', 'M15 19.4a8 8 0 0 1-6 0', 'M4.6 15a8 8 0 0 1 0-6', 'M9 4.6A8 8 0 0 1 12 4'],
  warn: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17v.5'],
  bug: ['M9 8V6a3 3 0 0 1 6 0v2', 'M7 9h10v5a5 5 0 0 1-10 0V9z', 'M12 13v6', 'M3 13h4', 'M17 13h4', 'M4 8l3 2', 'M20 8l-3 2', 'M4 19l3-2', 'M20 19l-3-2'],
  arrowOut: ['M7 17L17 7', 'M9 7h8v8'],
  arrowIn: ['M17 7L7 17', 'M15 17H7V9'],
  plus: ['M12 5v14', 'M5 12h14'],
  /* The tabs: tools (a wrench), prompts (a speech bubble), resources (a page). Debug uses the bug. */
  tool: ['M14.5 6.5a4 4 0 0 0 5 5l-8.8 8.8a2.1 2.1 0 0 1-3-3l8.8-8.8a4 4 0 0 0-2-2z', 'M14.5 6.5l2.5-2.5'],
  chat: ['M4 5h16v11H9l-5 4z', 'M8 9.5h8', 'M8 12.5h5'],
  page: ['M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v4h4', 'M8.5 12h7', 'M8.5 15.5h7'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.7', 'M20 4v4.5h-4.5'],
  pulse: ['M3 12h4l2.5-6 5 12 2.5-6h4'],
  key: ['M8 11.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7', 'M10.5 13L20 3.5', 'M17 6.5l2.5 2.5', 'M14.5 9l2 2'],
  save: ['M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4z', 'M8 4v5h7V4', 'M8 20v-6h8v6'],
  play: ['M8 5.5v13l10.5-6.5z'],
  stop: ['M7 7h10v10H7z'],
  book: ['M3 5.5h6a3 3 0 0 1 3 3V20a2.5 2.5 0 0 0-2.5-2.5H3z', 'M21 5.5h-6a3 3 0 0 0-3 3V20a2.5 2.5 0 0 1 2.5-2.5H21z'],
  bell: ['M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
  bellOff: ['M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0', 'M4 4l16 16'],
  braces: [
    'M9 4H8a2 2 0 0 0-2 2v3.5a2 2 0 0 1-2 2.5 2 2 0 0 1 2 2.5V18a2 2 0 0 0 2 2h1',
    'M15 4h1a2 2 0 0 1 2 2v3.5a2 2 0 0 0 2 2.5 2 2 0 0 0-2 2.5V18a2 2 0 0 1-2 2h-1',
  ],
  down: ['M6 9l6 6 6-6'],
  ban: ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17', 'M6 6l12 12'],
}
export function lineIcon(name, size = 16) {
  const svgNamespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNamespace, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  for (const pathData of ICON_PATHS[name]) {
    const path = document.createElementNS(svgNamespace, 'path')
    path.setAttribute('d', pathData)
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('stroke-width', '2')
    path.setAttribute('stroke-linecap', 'round')
    svg.append(path)
  }
  return svg
}
