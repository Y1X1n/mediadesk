export interface DouyinToolInfoDto {
  id: string;
  name: string;
  kind: 'http' | 'cli';
  endpoint: string;
  available: boolean;
  detail: string;
  loggedIn?: boolean;
  loginStatus?: 'none' | 'device_only' | 'logged_in';
  version?: string;
}

export interface DouyinToolsStatusDto {
  tools: DouyinToolInfoDto[];
}

export interface DouyinParseResultDto {
  via: string;
  title: string;
  authorName: string;
  authorUid: string;
  authorAvatar: string;
  videoUrl: string;
  musicUrl: string;
  coverUrl: string;
  images: string[];
}

export interface DouyinHotItemDto {
  rank?: number;
  word: string;
  hot_value?: number;
  video_count?: number;
  search_url?: string;
}

export interface DouyinHotResultDto {
  via: string;
  items: DouyinHotItemDto[];
}

export interface DouyinDepDto {
  available: boolean;
  path?: string;
  install?: { kind?: string; command?: string; hint?: string };
}

export interface DouyinVerbStatusDto {
  level: string;
  ready: boolean;
  blocked_by?: string[];
}

export interface DouyinDoctorDto {
  via: string;
  version: string;
  python?: string;
  platform?: string;
  executable?: string;
  state_dir?: { path: string; exists: boolean; mode?: string | null };
  cookies?: {
    path: string;
    exists: boolean;
    login_status?: 'none' | 'device_only' | 'logged_in';
    keys_present?: string[];
    age_days?: number | null;
  };
  deps?: { ffmpeg?: DouyinDepDto; playwright?: DouyinDepDto; whisper?: DouyinDepDto };
  capabilities?: { verbs?: Record<string, DouyinVerbStatusDto> };
}

export interface DouyinInspectDto {
  via: string;
  input?: string;
  resolved_url?: string;
  url_type?: string;
  ids?: Record<string, string>;
  capability?: string;
  suggested_verb?: string;
  note?: string;
}

export interface DouyinUserDto {
  via: string;
  sec_uid: string;
  uid?: string;
  unique_id?: string;
  nickname: string;
  signature?: string;
  follower_count?: number;
  following_count?: number;
  aweme_count?: number;
  total_favorited?: number;
  ip_location?: string;
  note?: string;
}

export interface DouyinLoginResultDto {
  via: string;
  saved_to: string;
  login_status: string;
  keys_present: string[];
}

export interface DouyinSearchItemDto {
  aweme_id: string;
  desc: string;
  author?: { nickname?: string; sec_uid?: string };
  stats?: { digg?: number; comment?: number; share?: number; collect?: number };
  create_time?: string | null;
  duration_s?: number | null;
  media_type?: string;
  share_url?: string;
}

export interface DouyinSearchResultDto {
  via: string;
  items: DouyinSearchItemDto[];
}

export interface DouyinDownloadResultDto {
  commentImport?: { added: number; skipped: number; files: number; message: string };
  via: string;
  path: string;
  count: number;
  files: string[];
  output: string;
  mode: string;
  limit: number;
  video: boolean;
  json: boolean;
}

export interface DouyinLiveResultDto {
  via: string;
  outDir: string;
  files?: string[];
  segments?: number;
  duration_s?: number;
  stopped_reason?: string | null;
  room?: Record<string, unknown>;
}

export interface DouyinTranscribeItemDto {
  input: string;
  transcript_path?: string;
}

export interface DouyinTranscribeResultDto {
  via: string;
  items: DouyinTranscribeItemDto[];
  count: number;
  failed: number;
  failed_items?: unknown[];
}
