import type { ReactElement } from 'react';

export type IconName =
  | 'menu'
  | 'panel-left'
  | 'calendar'
  | 'tasks'
  | 'scissors'
  | 'conversion'
  | 'bag'
  | 'copy'
  | 'list'
  | 'arrow-right'
  | 'chevron-down'
  | 'library'
  | 'pulse'
  | 'profile'
  | 'grid'
  | 'pen'
  | 'users'
  | 'settings'
  | 'plus'
  | 'chevron-left'
  | 'chevron-right'
  | 'search'
  | 'x'
  | 'check'
  | 'alert'
  | 'panel-right'
  | 'folder'
  | 'file'
  | 'clock'
  | 'trash'
  | 'refresh'
  | 'send'
  | 'stop'
  | 'radar'
  | 'film'
  | 'share'
  | 'spark'
  | 'star'
  | 'heart'
  | 'chart';

const PATHS: Record<IconName, ReactElement> = {
  menu: <path d="M3 6h18M3 12h18M3 18h18" />,
  'panel-left': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="16" rx="2" />
      <path d="M8 3v4m8-4v4M3.5 10h17M8 14h2m4 0h2M8 17h2" />
    </>
  ),
  tasks: <path d="m3.5 6.5 1.8 1.8L9 4.5M12 7h8M3.5 16.5l1.8 1.8L9 14.5M12 17h8" />,
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.5 8 20 20M8.5 16 20 4" />
    </>
  ),
  conversion: <path d="M3 4h18l-7 9v5.5l-4 2v-7.5z" />,
  bag: (
    <>
      <path d="M4 8h16l1 12H3L4 8Z" />
      <path d="M9 11V6a3 3 0 0 1 6 0v5" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 5.5v-1a1 1 0 0 0-1-1H5a1.5 1.5 0 0 0-1.5 1.5v9.5a1 1 0 0 0 1 1h1" />
    </>
  ),
  list: <path d="M4 5h.5M4 12h.5M4 19h.5M9 5h11M9 12h11M9 19h11" />,
  'arrow-right': <path d="M4 12h16m-6-6 6 6-6 6" />,
  'chevron-down': <path d="m5 9 7 7 7-7" />,
  library: <path d="M4 4v16M9 4v16M13 5l4-1 4 15-4 1z" />,
  pulse: <path d="M2 12h5l3-8 4 16 3-8h5" />,
  profile: (
    <>
      <circle cx="12" cy="7.5" r="3.6" />
      <path d="M4.5 20c0-4 3-6 7.5-6s7.5 2 7.5 6" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
    </>
  ),
  pen: (
    <>
      <path d="M4 20l4.2-1 10.6-10.6a2.1 2.1 0 0 0-3-3L5.2 16l-1.2 4z" />
      <path d="M14.5 5.5l3 3" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 20c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <path d="M16 5.5a3 3 0 0 1 0 5.8" />
      <path d="M17.5 15.2c2 .6 3.5 2.2 3.5 4.8" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  'chevron-left': <path d="M14.5 5.5L8 12l6.5 6.5" />,
  'chevron-right': <path d="M9.5 5.5L16 12l-6.5 6.5" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M15.5 15.5L20 20" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M4.5 12.5l5 5 10-11" />,
  alert: (
    <>
      <path d="M12 4l9 16H3l9-16z" />
      <path d="M12 9.5v4.5M12 17v.5" />
    </>
  ),
  'panel-right': (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M14.5 4.5v15" />
    </>
  ),
  folder: (
    <path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11z" />
  ),
  file: (
    <>
      <path d="M6 3.5h7l5 5v12H6z" />
      <path d="M13 3.5v5h5" />
      <path d="M9 13h6M9 16.5h6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6.5 7l1 13h9l1-13" />
      <path d="M10 11v5M14 11v5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 6.3" />
      <path d="M20 4.5V11h-6.5" />
    </>
  ),
  send: <path d="M4 12l16-7-5.5 15-3-6-7.5-2z" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.6" />,
  radar: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12l6-6" />
      <circle cx="12" cy="12" r="0.8" />
    </>
  ),
  film: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M8 4.5v15M16 4.5v15M3.5 9h4.5M3.5 15h4.5M16 9h4.5M16 15h4.5" />
    </>
  ),
  share: (
    <>
      <path d="M12 15V4M8 7.5L12 3.5l4 4" />
      <path d="M5 12v6.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V12" />
    </>
  ),
  star: (
    <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9 2.6-5.3z" />
  ),
  chart: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  heart: <path d="M12 20s-7-4.5-7-9.5A4 4 0 0 1 12 7a4 4 0 0 1 7 3.5C19 15.5 12 20 12 20z" />,
  spark: (
    <>
      <path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9L12 3.5z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

export function BrandMark(): ReactElement {
  return (
    <span
      className="brand-mark"
      aria-hidden="true"
      style={{
        width: 32,
        height: 32,
        borderRadius: 10,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--md-sidebar-active-bg)',
        color: 'var(--md-on-accent)',
        fontWeight: 800,
        fontSize: 16,
        letterSpacing: '-0.04em',
        boxShadow: 'var(--md-shadow-btn), 0 4px 12px var(--md-accent-glow)',
      }}
    >
      M
    </span>
  );
}
