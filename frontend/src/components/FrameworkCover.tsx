import type { ReactElement } from 'react';
type FrameworkCategoryDto = string;

// Small vector covers keep each category recognizable even in the compact view.
const COVERS: Record<FrameworkCategoryDto, ReactElement> = {
  pain_reversal: (
    <>
      <circle cx="114" cy="48" r="61" fill="#c1e879" />
      <path fill="#173a2a" d="M20 96 66 23l23 37 29-46h-17V-2h49v49h-17V27L89 97 66 60 43 96Z" />
      <circle cx="48" cy="16" r="8" fill="#fffde9" />
      <path fill="#559a51" d="m94 96 35-55 34 55Z" />
      <path fill="#fffde9" d="m145 96 25-39 25 39Z" />
    </>
  ),
  checklist: (
    <g transform="translate(2 -3) rotate(-18 104 52)">
      {[0, 1, 2].map((i) => (
        <g key={i} transform={'translate(' + 8 * i + ' ' + (2 - i) * 27 + ')'}>
          <path d="M43 18 67 1h108l-25 17Z" fill={['#4a69bd', '#7e9def', '#f5faff'][i]} />
          <path d="M43 18h107v13H43z" fill={['#182d67', '#365bb5', '#87abff'][i]} />
          <path d="m150 18 25-17v13l-25 17Z" fill="#23376c" />
        </g>
      ))}
      <path d="M135 -19h4v12h12v4h-12V9h-4V-3h-12v-4h12z" fill="#203978" />
    </g>
  ),
  story_empathy: (
    <>
      <circle cx="86" cy="48" r="58" fill="#f0a769" />
      <circle cx="132" cy="48" r="58" fill="#ffebbd" />
      <path d="M109-5a58 58 0 0 0 0 106 58 58 0 0 0 0-106Z" fill="#e66b42" />
      <path fill="#572722" d="M86 29h21v19L94 67H82l10-18h-6zm28 0h21v19l-13 19h-12l10-18h-6z" />
      <path fill="#fff9ea" d="m50 4 3 11 11 3-11 3-3 11-3-11-11-3 11-3z" />
    </>
  ),
  store_local: (
    <>
      <path fill="#529a88" d="M28 97V59c0-35 46-35 46 0v38Z" />
      <path fill="#0d4949" d="M65 96V47a45 45 0 1 1 90 0v49Z" />
      <path fill="#69bfa8" d="M93 96V58a25 25 0 0 1 50 0v38Z" />
      <path fill="#e4f5cb" d="M119 96V60c0-15 24-15 24 0v36Z" />
      <path fill="#ffe793" d="M144 96V74c0-25 36-25 36 0v22Z" />
      <circle cx="50" cy="18" r="12" fill="#fefbea" />
    </>
  ),
  opinion_debate: (
    <>
      <path fill="#a992df" d="M42 8h105v63H76L53 90l3-19H42Z" transform="rotate(-11 90 39)" />
      <path fill="#463367" d="M76 19h93v54h-9l5 19-27-19H76Z" transform="rotate(9 120 50)" />
      {[101, 122, 143].map((x, i) => (
        <circle key={x} cx={x} cy={43 + i * 3} r="6" fill="#f6efda" />
      ))}
      <path stroke="#593f89" strokeWidth="4" d="m23 17 11 7m-16 8 12 3m-1-30 10 12" />
    </>
  ),
  compare_review: (
    <>
      <path fill="#eab353" d="M21 96 84-3h47L69 96Z" />
      <path fill="#fbf8ea" d="M69 96 131-3h29L98 96Z" />
      <path fill="#4a3a21" d="M98 96 160-3h24L122 96Z" />
      <circle cx="79" cy="50" r="27" fill="#493720" />
      <path fill="#fff6db" d="M79 23a27 27 0 0 1 0 54Z" />
      <circle cx="142" cy="48" r="15" fill="#ffcd72" />
    </>
  ),
  case_demo: (
    <>
      <path fill="#6c90bb" d="M41 32h113v78H41Z" transform="rotate(-14 98 70)" />
      <path fill="#f5faff" d="M51 12h109v73H51Z" transform="rotate(8 100 44)" />
      <path fill="#213e70" d="M56 27h112v63H56Z" transform="rotate(8 110 52)" />
      <path fill="#c1d5ff" d="m104 43 24 18-28 11Z" />
      <circle cx="32" cy="17" r="8" fill="#34689b" />
    </>
  ),
  long_article: (
    <g transform="rotate(-15 98 45)">
      <path fill="#ca7c75" d="M31 15h95v104H31Z" />
      <path fill="#73352d" d="M51 5h96v111H51Z" />
      <path fill="#fff5ed" d="M70-3h99v110H70Z" />
      <path stroke="#744043" strokeWidth="4" d="M83 26h66M83 38h42M83 50h66M83 62h58" />
      <path fill="#e6958d" d="M133-5h18v24l-9-6-9 6Z" />
    </g>
  ),
};

export function FrameworkCover({ category }: { category: FrameworkCategoryDto }): ReactElement {
  return (
    <svg
      className="framework-art"
      aria-hidden="true"
      viewBox="0 0 178 96"
      preserveAspectRatio="xMaxYMid slice"
    >
      {COVERS[category] ?? COVERS.case_demo}
    </svg>
  );
}
