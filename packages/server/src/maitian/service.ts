import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import type { AnalyticsService } from '../analytics/service.js';
import type { MediaService } from '../media/service.js';
import type { ProjectsService } from '../projects/service.js';
import type { ModelRegistry } from '../pi/models.js';
import type { Workspace } from '../storage/workspace.js';
import { LoginDoctorService } from './login-doctor.js';
import { MaitianCollectors } from './collectors.js';
import { FeishuNotifier } from './feishu.js';
import { MaitianReviewService } from './review.js';
import { PublishProjectService } from './publish-export.js';
import {
  MAITIAN_PLATFORMS,
  type DoctorResult,
  type EpisodeReview,
  type FaststartCheck,
  type FollowerCollectResult,
  type MaitianPlatform,
  type MaitianPlatformState,
  type MaitianSchedule,
  type MaitianWork,
  type PlatformSyncResult,
  type WorkCollectResultItem,
} from './types.js';
import type { PublishExportResult, PublishExportOptions } from './publish-export.js';

const FEISHU_PROVIDER = 'maitian-feishu';

/** 登录页跳转到创作者后台 URL 的识别规则（仅用于自动检测，不做任何绕过）。 */
const LOGIN_SUCCESS_PATTERNS: Record<MaitianPlatform, RegExp> = {
  bilibili: /member\.bilibili\.com/i,
  douyin: /creator\.douyin\.com\/(?:creator-micro|creator-center)/i,
  xhs: /creator\.xiaohongshu\.com\/(?!login)/i,
  channels: /channels\.weixin\.qq\.com\/platform/i,
  wechat: /mp\.weixin\.qq\.com\/.*[?&]token=/i,
  youtube: /studio\.youtube\.com\/(?!.*accounts\.google)/i,
  x: /x\.com\/(?!i\/flow\/login|login)/i,
};

export interface MaitianServiceDeps {
  db: Db;
  getCdp: () => ChromiumCdpDriver;
  analytics: AnalyticsService;
  models: ModelRegistry;
  media: MediaService;
  projects: ProjectsService;
  workspace: Workspace;
  getFfmpegPath: () => string | null;
  getSchedule: () => MaitianSchedule;
  setSchedule: (schedule: MaitianSchedule) => void;
}

export class MaitianService {
  readonly doctor: LoginDoctorService;
  readonly collectors: MaitianCollectors;
  readonly review: MaitianReviewService;
  readonly publish: PublishProjectService;
  readonly feishu: FeishuNotifier;
  private timer: NodeJS.Timeout | null = null;
  private runningDaily = false;
  private lastDailyRun = '';

  constructor(private readonly deps: MaitianServiceDeps) {
    this.doctor = new LoginDoctorService(deps.db, deps.getCdp);
    this.collectors = new MaitianCollectors(deps.db, deps.getCdp, this.doctor, deps.analytics);
    this.feishu = new FeishuNotifier(
      () => deps.models.getProviderKey(FEISHU_PROVIDER),
      async (webhook) => {
        await deps.models.saveProviderKey(FEISHU_PROVIDER, webhook);
      },
    );
    this.review = new MaitianReviewService(deps.db, deps.models, this.feishu);
    this.publish = new PublishProjectService(
      deps.workspace,
      deps.projects,
      deps.media,
      deps.getFfmpegPath,
    );
  }

  ensureStates(): void {
    this.doctor.ensureStates();
  }

  listPlatforms(): MaitianPlatformState[] {
    return this.doctor.listStates();
  }

  setEnabled(platform: string, enabled: boolean): MaitianPlatformState {
    return this.doctor.setEnabled(platform, enabled);
  }

  openLogin(platform: string): Promise<{ platform: string; tabId: string; url: string }> {
    return this.doctor.openLogin(platform);
  }

  runDoctor(platforms?: string[]): Promise<DoctorResult> {
    return this.doctor.doctor(platforms);
  }

  collectFollowers(platforms?: string[]): Promise<FollowerCollectResult[]> {
    return this.collectors.collectFollowers(platforms);
  }

  collectWorks(platforms?: string[]): Promise<WorkCollectResultItem[]> {
    return this.collectors.collectWorks(platforms);
  }

  syncPlatform(platform: string): Promise<PlatformSyncResult> {
    const definition = MAITIAN_PLATFORMS.find((item) => item.platform === platform);
    if (definition === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知平台：${platform}`);
    }
    return this.collectors.syncPlatform(definition.platform);
  }

  syncAll(): Promise<PlatformSyncResult[]> {
    return this.collectors.syncAll();
  }

  /** 轻量登录轮询：只读已开标签页 URL，不新开弹窗、不打断扫码。 */
  async loginPoll(platform: string): Promise<{ platform: MaitianPlatform; loggedIn: boolean; url: string | null }> {
    const definition = MAITIAN_PLATFORMS.find((item) => item.platform === platform);
    if (definition === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知平台：${platform}`);
    }
    const targets = await this.deps.getCdp().listOpenTargets();
    const match = targets.find((target) => target.url.length > 0 && target.url !== 'about:blank');
    const urls = targets.map((target) => target.url);
    const pattern = LOGIN_SUCCESS_PATTERNS[definition.platform];
    const success = urls.find((targetUrl) => pattern.test(targetUrl)) ?? null;
    return { platform: definition.platform, loggedIn: success !== null, url: success ?? match?.url ?? null };
  }

  listWorks(): MaitianWork[] {
    return this.collectors.listWorks();
  }

  listFollowerHistory(): ReturnType<MaitianCollectors['listFollowerHistory']> {
    return this.collectors.listFollowerHistory();
  }

  generateReview(input: {
    milestoneDay: number;
    projectId?: string | null;
    notify?: boolean;
  }): Promise<EpisodeReview> {
    return this.review.generate(input);
  }

  listReviews(projectId?: string | null): EpisodeReview[] {
    return this.review.listReviews(projectId);
  }

  exportPublishProject(
    projectId: string,
    options: PublishExportOptions = {},
  ): Promise<PublishExportResult> {
    return this.publish.exportProject(projectId, options);
  }

  fixFaststart(
    projectId: string,
    relPath: string,
  ): Promise<{ outputRelPath: string; faststart: FaststartCheck }> {
    return this.publish.fixFaststart(projectId, relPath);
  }

  feishuInfo(): Promise<{ configured: boolean; maskedWebhook: string }> {
    return this.feishu.info();
  }

  saveFeishu(webhook: string): Promise<{ configured: boolean; maskedWebhook: string }> {
    return this.feishu.save(webhook);
  }

  testFeishu(): Promise<{ sent: boolean; message: string }> {
    return this.feishu.test();
  }

  schedule(): MaitianSchedule {
    return this.deps.getSchedule();
  }

  saveSchedule(schedule: MaitianSchedule): MaitianSchedule {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '每日采集时间必须是 HH:mm（24 小时制）。');
    }
    const next: MaitianSchedule = {
      dailyCollect: schedule.dailyCollect === true,
      time: schedule.time,
      autoReview: schedule.autoReview !== false,
    };
    this.deps.setSchedule(next);
    this.startScheduler();
    return next;
  }

  startScheduler(): void {
    this.stopScheduler();
    const schedule = this.deps.getSchedule();
    if (!schedule.dailyCollect) {
      return;
    }
    const timer = setInterval(() => {
      const now = new Date();
      const pad = (value: number): string => String(value).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      if (clock === schedule.time && this.lastDailyRun !== stamp && !this.runningDaily) {
        this.lastDailyRun = stamp;
        void this.runDailyCollection();
      }
    }, 60_000);
    timer.unref();
    this.timer = timer;
  }

  stopScheduler(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async runDailyCollection(): Promise<void> {
    this.runningDaily = true;
    try {
      const loggedIn = this.doctor
        .listStates()
        .some((state) => state.enabled && state.loginStatus === 'logged_in');
      if (!loggedIn) {
        logger.info('每日自动采集跳过：没有已登录平台');
        return;
      }
      await this.collectors.syncAll();
      if (this.deps.getSchedule().autoReview) {
        for (const day of [1, 3, 7]) {
          try {
            await this.review.generate({ milestoneDay: day, notify: true });
          } catch {
            // 该节点没有快照时跳过，不影响其他节点。
          }
        }
      }
      logger.info('每日自动采集完成', { at: nowIso() });
    } catch (error) {
      logger.warn('每日自动采集失败', {
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.runningDaily = false;
    }
  }
}
