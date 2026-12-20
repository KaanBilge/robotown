const paths = {
  chart: 'M4 20V10m6 10V4m6 16v-7m5 7H2',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.7 2.45Q12 12.5 12 14m0 3v.1',
  box: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5M3 7l9 5v10M7.5 4.5l9 5V13',
  boxes: 'm12 2 5 3v5l-5 3-5-3V5l5-3Zm0 11v6l-5 3-5-3v-6l5-3m10 0 5 3v6l-5 3-5-3M7 5l5 3 5-3m-5 3v5m-10 0 5 3 5-3 5 3 5-3M7 16v6m10-6v6',
  timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM10 2h4m-2 0v3m0 9 3-4m3-2 2-2',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  shrink: 'M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5',
  reset: 'M3 11a9 9 0 1 1 2.4 7M3 4v7h7',
  down: 'm6 9 6 6 6-6',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7l1-7Z',
  hive: 'm12 2 5 3v5l-5 3-5-3V5l5-3ZM7 10l-5 3v6l5 3 5-3v-6m5-3 5 3v6l-5 3-5-3',
  bot: 'M7 7h10q4 0 4 4v6q0 3-4 3H7q-4 0-4-3v-6q0-4 4-4Zm5 0V3h-2M1 12v4m22-4v4M9 12v3m6-3v3',
  unplug: 'm3 21 4-4m10-10 4-4M5 12l7 7-1 1a5 5 0 0 1-7-7l1-1Zm7-7 7 7 1-1a5 5 0 0 0-7-7l-1 1ZM7 14l3-3m0 6 3-3',
  play: 'M6 4Q6 2 8 3l13 8q1.5 1 0 2L8 21q-2 1-2-1Z',
  pause: 'M5 4h4v16H5zM15 4h4v16h-4z',
}

export type Icon = keyof typeof paths
export function icon(name: Icon) {
  const fill = name === 'play' || name === 'pause' ? 'currentColor' : 'none'
  return '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="' + fill +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>'
}

export function crate(color: string) {
  return `<svg width="25" height="25" viewBox="0 0 24 24" aria-hidden="true" fill="var(--${color})">
    <path d="m12 1 10 5.5v11L12 23 2 17.5v-11Z"/>
    <path fill="#fff" opacity=".28" d="m12 1 10 5.5L12 12 2 6.5Z"/>
    <path fill="#000" opacity=".18" d="M22 6.5v11L12 23V12Z"/>
    <path fill="none" stroke="#192230" stroke-width="1.25" d="m2 6.5 10 5.5 10-5.5M12 12v11M7 3.75l10 5.5V13"/>
  </svg>`
}
