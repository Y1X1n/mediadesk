const icons = {
  bulb: 'M9 18h6M10 21h4M9 15c0-3-4-3-4-8a7 7 0 0 1 14 0c0 5-4 5-4 8Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42M6.35 17.65l-1.42 1.42M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  file: 'M6 3h8l5 5v12q0 1-1 1H6q-1 0-1-1V4q0-1 1-1M14 3v6h5M8 13h7M8 17h5',
  book: 'M12 5C8 2 4 3 2 4v15c2-1 6-2 10 1 4-3 8-2 10-1V4c-2-1-6-2-10 1v15',
  archive: 'M4 9v11h16V9M3 4h18v5H3zM9 13h6',
  radar: 'M12 12 21 3M14 3a9.2 9.2 0 1 0 7 7M12 7a5 5 0 1 0 5 5',
  pin: 'M7 3h10q1 0 1 1v17l-6-4-6 4V4q0-1 1-1z',
  mark: 'M5 3h14v18l-7-5-7 5z',
  star: 'M12 2 15 8.5 22 9.5 17 14.5 18 21.5 12 18 6 21.5 7 14.5 2 9.5 9 8.5Z',
  edit: 'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8M17 3l4 4-10 10-5 1 1-5z',
  folder: 'M2 6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z',
  settings: 'M4 7h8m4 0h4M4 17h4m4 0h8M16 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  workflow: 'M3 4h7v6H3zM14 14h7v6h-7zM10 7h5a3 3 0 0 1 3 3v4M6 10v4a3 3 0 0 0 3 3h5',
  down: 'm7 10 5 5 5-5',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6 6-6-6 6-6',
  redo: 'M3 11a9 9 0 0 1 16-5l2 3m-6 0h6V3M21 13a9 9 0 0 1-16 5l-2-3m6 0H3v6',
  hist: 'M3 11a9 9 0 1 1 2 7M3 4v7h6m3-4v5l3 2',
  search: 'M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0m-2 5 6 6',
  check: 'm5 12 5 5 10-11',
  plus: 'M5 12h14M12 5v14',
  comment: 'M21 11a9 8 0 0 1-9 8H7l-4 2 1-5a8 8 0 0 1-1-5 9 8 0 0 1 18 0M8 10h8m-8 4h4',
  play: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M10 8l6 4-6 4z',
  user: 'M4 21a8 7 0 0 1 16 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  photo: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  expand: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  stack: 'm2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  branch:
    'M6 7v10m2-5h4q6 0 6-5M9 4a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 20a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 4a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  lines: 'M4 6h16M4 12h16M4 18h10',
  eye: 'M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l3 2',
  message: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12q0 2-2 2H8l-5 3zM8 9h8m-8 4h5',
  backedit: 'M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12',
  link: 'M9 15l6-6M10 6l2-2a5 5 0 0 1 8 8l-2 2M6 10l-2 2a5 5 0 0 0 8 8l2-2',
  quote: 'M3 12a7 7 0 0 1 7-7v3a4 4 0 0 0-4 4h4v7H3zm11 0a7 7 0 0 1 7-7v3a4 4 0 0 0-4 4h4v7h-7z',
};
export type SymbolName = keyof typeof icons;
export function Glyph({ name, size = 18 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
