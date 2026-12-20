export interface CardSlideDto {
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

export interface CardDeckDto {
  id: string;
  projectId: string | null;
  accountId: string | null;
  title: string;
  deckType: string;
  themeId: string;
  publishStatus: string;
  slides: CardSlideDto[];
  exportDirRelPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CardDeckSummaryDto {
  id: string;
  title: string;
  projectId: string | null;
  themeId: string;
  slideCount: number;
  exportDirRelPath: string | null;
  updatedAt: string;
}

export interface CardExportResultDto {
  dirRelPath: string;
  absoluteDir: string;
  files: string[];
  pngBytes: number[];
  widths: number[];
  heights: number[];
}
