import pathlib

p = pathlib.Path('packages/engine/src/index.ts')
s = p.read_text(encoding='utf-8')

s = s.replace(
    "import { RadarService } from './radar/service.js';",
    """import { RadarService } from './radar/service.js';
import { LinkResolverService } from './resolver/service.js';
import { NewsService } from './news/service.js';
import { CreatorsService } from './creators/service.js';""",
)

s = s.replace(
    "export * from './analytics/service.js';",
    """export * from './analytics/service.js';
export * from './resolver/share.js';
export * from './resolver/redirect.js';
export * from './resolver/adapters.js';
export * from './resolver/service.js';
export * from './radar/discover.js';
export * from './news/rss.js';
export * from './news/service.js';
export * from './creators/service.js';""",
)

s = s.replace(
    """  readonly analytics: AnalyticsService;
  readonly copilot: CopilotService;""",
    """  readonly analytics: AnalyticsService;
  readonly resolver: LinkResolverService;
  readonly news: NewsService;
  readonly creators: CreatorsService;
  readonly copilot: CopilotService;""",
)

s = s.replace(
    """    this.radar = new RadarService(this.db, this.deepseek);""",
    """    this.resolver = new LinkResolverService({
      getConfig: () =>
        this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG),
      getResolverToken: () => this.models.getProviderKey(PROVIDER_RESOLVER),
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
      getYtdlpPath: () => this.mediaToolPaths().ytdlpPath ?? null,
    });
    this.radar = new RadarService(this.db, this.deepseek, {
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
    });""",
)

s = s.replace(
    """    this.media = new MediaService(this.db, this.workspace, this.projects, () =>
      this.mediaToolPaths(),
    );""",
    """    this.media = new MediaService(this.db, this.workspace, this.projects, () =>
      this.mediaToolPaths(),
    );
    this.news = new NewsService(this.db, this.projects, this.deepseek);
    this.creators = new CreatorsService(this.db, this.resolver, {
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
      getTikhub: () => {
        const config = this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG);
        return config.provider === 'tikhub'
          ? { baseUrl: config.baseUrl, token: undefined }
          : null;
      },
    });""",
)

# fix tikhub token by async impossible; use config token via credential? getTikhub is sync. Change interface later.
p.write_text(s, encoding='utf-8')
print('engine wave2 wiring patched')