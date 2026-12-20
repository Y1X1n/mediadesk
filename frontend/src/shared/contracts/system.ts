export interface SystemServiceDto {
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqliteReadable: boolean;
}

export interface SystemChannelDto {
  id: string;
  handleName: string;
  authMode: string;
  platformUid: string | null;
  lastSyncedAt: string | null;
}

export interface SystemDoctorDto {
  platform: string;
  loggedIn: boolean;
  state: string;
  reason: string;
  at: string;
}

export interface SystemPlatformDto {
  id: string;
  name: string;
  disabled: boolean;
  doctor: SystemDoctorDto | null;
  channels: SystemChannelDto[];
  lastSyncedAt: string | null;
}

export interface SystemScheduleCollectDto {
  mode: 'interval' | 'daily' | 'off';
  minutes?: number;
  times?: string[];
}

export interface SystemSchedulesDto {
  collect: SystemScheduleCollectDto;
}

export interface SystemJobDto {
  id: string;
  type: string;
  state: string;
  total: number;
  done: number;
  errorText: string;
  updatedAt: string;
}

export interface SystemJobsDto {
  running: number;
  failed: number;
  done: number;
  recent: SystemJobDto[];
}

export interface SystemActivityDto {
  ts: string;
  kind: string;
  text: string;
}

export interface SystemSourceDto {
  id: string;
  platform: string;
  provider: string;
  authStatus: string;
  healthOk: boolean;
  detail: string;
  checkedAt: string;
}

export interface SystemOverviewDto {
  service: SystemServiceDto;
  platforms: SystemPlatformDto[];
  disabledPlatforms: string[];
  sources: SystemSourceDto[];
  schedules: SystemSchedulesDto;
  jobs: SystemJobsDto;
  activity: SystemActivityDto[];
}
