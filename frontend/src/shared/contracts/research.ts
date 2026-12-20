export interface ResearchConfigDto {
  searxngBaseUrl: string;
  order: string[];
  chromiumEngine: string;
}

export interface ResearchSearchItemDto {
  title: string;
  url: string;
  snippet: string;
  source: string;
  rank: number;
}

export interface ResearchSearchResultDto {
  query: string;
  backend: string;
  items: ResearchSearchItemDto[];
  attempts: Array<{ backend: string; ok: boolean; count: number; message: string }>;
}

export interface FetchedPageDto {
  previewHash?: string;
  canonicalUrl: string;
  title: string;
  author: string;
  publishedAt: string | null;
  excerpt: string;
  contentMarkdown: string;
  charCount: number;
  fetchedBy: string;
}
