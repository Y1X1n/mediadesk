export type CardThemeId =
  'editorial_paper' | 'swiss_minimal' | 'warm_spark' | 'ink_tech' | 'clean_tutorial';

export interface CardSlide {
  id: string;
  index: number;
  kind: 'cover' | 'step' | 'list' | 'quote' | 'summary';
  kicker: string;
  heading: string;
  body: string;
  bullets: string[];
  highlightBox: string;
  imageDataUrl?: string | null;
  imageRelPath?: string | null;
  footnote: string;
}

export interface CardDeck {
  id: string;
  projectId: string | null;
  accountId: string | null;
  title: string;
  deckType: string;
  themeId: CardThemeId;
  publishStatus: string;
  slides: CardSlide[];
  exportDirRelPath: string | null;
  createdAt: string;
  updatedAt: string;
}
