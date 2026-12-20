export interface VersionPreview {
  revision?: string;
  source: string;
  updatedAt: string | null;
  relPath: string;
  label: string;
  content: string;
}

export interface PrepDocsView {
  current: boolean;
  source: string;
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
}
