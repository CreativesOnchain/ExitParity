const shapes = {
  overview: 'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
  lab: 'M9 3h6m-5 0v6l-6 10q-1 2 2 2h12q3 0 2-2L14 9V3M7.5 14h9',
  ledger: 'M6 5h14M6 12h14M6 19h14M2 5h.25M2 12h.25M2 19h.25',
  plus: 'M5 12h14M12 5v14',
  down: 'm6 9 6 6 6-6',
  chev: 'm9 6 6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  left: 'M20 12H4m6-6-6 6 6 6',
  up: 'M12 20V4m-6 6 6-6 6 6',
  shield: 'm12 3 8 3v6c0 5-5 8-8 10-3-2-8-5-8-10V6z m-3.25 9 2.3 2.4L15.5 10',
  check: 'm5 12 4 4L19 6',
  circle: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7.7 12.5l3 3 5.7-6',
  external: 'M14 4h6v6M20 4l-9 9M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  download: 'M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3M12 3v12l-5-5m5 5 5-5',
  copy: 'M10 9h9a1 1 0 0 1 1 1v10H10a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1 M5 15H4V4h11v1',
  close: 'M6 6l12 12M18 6 6 18',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v5 M12 8v.2',
  reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  broker: 'M3 9h18L12 3z M3 21h18M6 12v6M12 12v6M18 12v6',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M5 21v-2a7 5 0 0 1 14 0v2',
  swap: 'M4 8h15l-4-4m5 12H5l4 4',
  trend: 'M3 17l7-7 4 4 7-8 M15 6h6v6',
  play: 'M7 4v16l13-8z',
  wallet: 'M20 9V6H5a2 2 0 0 1 0-4h12v4 M3 4v14q0 2 2 2h15v-5 M21 10h-5a2 2 0 0 0 0 5h5z',
  layers: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5M2 16l10 5 10-5',
  minus: 'M5 12h14',
  alert: 'M12 3 2 21h20zM12 10v4m0 3v.1',
  filter:
    'M3 7h5m4 0h9m-18 10h10m4 0h4M10 5a2 2 0 1 1 0 4 2 2 0 1 1 0-4m5 10a2 2 0 1 1 0 4 2 2 0 1 1 0-4',
  receipt: 'M5 3v18l3.5-2 3.5 2 3.5-2 3.5 2V3zM9 8h6M9 12h6',
};
export function icon(k, n = 18) {
  return `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[k]}"/></svg>`;
}

// The two strands represent direct and broker records meeting the same price.
export function strands() {
  const lines = Array.from({ length: 62 }, (_, j) => {
    const t = j / 61,
      y = 51 + t * 145;
    return `<path d="M-10 ${y} C120 ${y - 140 * t} 165 ${225 - 199 * t} 285 ${141 - 7 * t} C380 ${72 + 150 * t} 442 ${-105 + 260 * t} 590 ${88 + 65 * t}"/>`;
  }).join('');
  return `<svg class="strands" viewBox="0 0 560 240" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="silk"><stop stop-color="#dbc2ff" stop-opacity="0"/><stop offset=".3" stop-color="#d1a7ff" stop-opacity=".18"/><stop offset=".65" stop-color="#dcc6ff" stop-opacity=".73"/><stop offset="1" stop-color="#bfefff" stop-opacity=".7"/></linearGradient></defs><g fill="none" stroke="url(#silk)" stroke-width=".9">${lines}</g></svg>`;
}
