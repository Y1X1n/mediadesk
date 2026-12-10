import type { TextContent } from '@earendil-works/pi-ai';
import type { AgentTool, AgentToolParams } from '@earendil-works/pi-agent-core';
import { bool, obj, opt, str } from '@earendil-works/pi-schema';
import {
  createDeaiRewriteScriptTool,
  createDeconstructReferenceTool,
  createGeneratePrepDocsTool,
  createGenerateScriptVariantsTool,
  createImportReferenceTextTool,
  createSearchReferencesTool,
} from './creation-tools.js';
import {
  createExportJianyingDraftTool,
  createGenerateCoverImageTool,
  createPlanVideoEditTool,
  createTranscribeMediaTool,
} from './media-tools.js';
import {
  createAnalyzePublishReviewTool,
  createFormatWechatArticleTool,
  createPlatformExportPackTool,
} from './publish-tools.js';
import {
  createCreateCardDeckTool,
  createGetDeepBreakdownTool,
  createResolveShareLinkTool,
  createScanComplianceTool,
  createScoreViralTool,
} from './v5-tools.js';
import type { AccountsService } from '../../accounts/service.js';
import type { ProjectsService } from '../../projects/service.js';
import type { Workspace } from '../../storage/workspace.js';
import type { RadarService } from '../../radar/service.js';
import type { DeconstructService } from '../../deconstruct/service.js';
import type { WritingService } from '../../writing/service.js';
import type { MediaService } from '../../media/service.js';
import type { AsrService } from '../../media/asr.js';
import type { EditDirectorService } from '../../media/edit-director.js';
import type { ImageGenerationService } from '../../integrations/image-gen.js';
import type { JianyingService } from '../../media/jianying.js';
import type { WechatService } from '../../publish/wechat.js';
import type { ExportPackService } from '../../publish/export-pack.js';
import type { ReviewService } from '../../publish/review.js';
import type { ResolverLike } from '../../resolver/share.js';
import type { DeepReportService } from '../../deconstruct/deep-report-service.js';
import type { ComplianceService } from '../../writing/compliance.js';
import type { ViralScoreService } from '../../writing/viral-score.js';
import type { CardsService } from '../../cards/service.js';
import {
  createCompareCreatorsTool,
  createFetchWebPageTool,
  createGenerateFromFrameworkTool,
  createListFrameworksTool,
  createListHotspotsTool,
  createListTrackedCreatorsTool,
  createMaitianDoctorTool,
  createRefreshHotspotsTool,
  createSearchWebTool,
  type V6ToolServices,
} from './v6-tools.js';

export interface ToolServices extends V6ToolServices {
  workspace: Workspace;
  projects: ProjectsService;
  accounts: AccountsService;
  radar: RadarService;
  deconstruct: DeconstructService;
  writing: WritingService;
  media: MediaService;
  asr: AsrService;
  imageGen: ImageGenerationService;
  editDirector: EditDirectorService;
  jianying: JianyingService;
  wechat: WechatService;
  exportPack: ExportPackService;
  review: ReviewService;
  resolver: ResolverLike;
  deepReport: DeepReportService;
  compliance: ComplianceService;
  viral: ViralScoreService;
  cards: CardsService;
}

export interface CopilotApplyAction {
  kind: 'apply_script';
  projectId: string;
  versionRelPath: string;
  label: string;
  charCount: number;
}

export function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

export const listProjectsSchema = obj({});

export function createListProjectsTool(
  services: ToolServices,
): AgentTool<typeof listProjectsSchema> {
  return {
    name: 'list_projects',
    label: '查看项目列表',
    description:
      '列出工作区内的全部创作项目，返回每个项目的 ID、标题、当前阶段、所属账号与字数。需要了解有哪些项目时先调用它。',
    parameters: listProjectsSchema,
    execute: async () => {
      const projects = services.projects.list();
      const lines = projects.map((project) => {
        const account =
          project.accountId === null
            ? '无账号'
            : (services.accounts.list().find((item) => item.id === project.accountId)?.name ??
              '未知账号');
        return `- ${project.title}（ID：${project.id}｜阶段：${project.stage}｜账号：${account}｜创建：${project.createdAt.slice(0, 10)}）`;
      });
      const text =
        projects.length === 0
          ? '当前工作区还没有项目。可以调用 create_project 创建第一个项目。'
          : `共 ${projects.length} 个项目：\n${lines.join('\n')}`;
      return {
        content: textContent(text),
        details: { count: projects.length },
      };
    },
  };
}

export const getProjectScriptSchema = obj({
  projectId: str({ description: '项目 ID，可从 list_projects 获得' }),
  includeVersions: opt(bool({ description: '为真时附带历史版本列表' })),
});

export function createGetProjectScriptTool(
  services: ToolServices,
): AgentTool<typeof getProjectScriptSchema> {
  return {
    name: 'get_project_script',
    label: '读取项目稿件',
    description:
      '读取指定项目的当前主稿 script.md 内容与元信息（标题、阶段、字数、最近更新时间），可选附带历史版本列表。',
    parameters: getProjectScriptSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof getProjectScriptSchema>,
    ) => {
      const project = services.projects.get(params.projectId);
      const script = await services.projects.readScript(params.projectId);
      const content =
        script.content.length > 7000
          ? `${script.content.slice(0, 5000)}\n\n…（中间省略 ${script.content.length - 7000} 字）…\n\n${script.content.slice(-2000)}`
          : script.content;
      const versions =
        params.includeVersions === true
          ? services.projects.listVersions(params.projectId).slice(0, 10)
          : [];
      const header = [
        `项目：${project.title}`,
        `阶段：${project.stage}`,
        `字数：${script.charCount}`,
        `最近更新：${script.updatedAt ?? '尚未保存'}`,
      ].join('｜');
      const versionText =
        versions.length === 0
          ? ''
          : `\n\n历史版本：\n${versions
              .map((version) => `- ${version.relPath}｜${version.label}｜${version.charCount} 字`)
              .join('\n')}`;
      return {
        content: textContent(
          `${header}\n\n--- 当前主稿 ---\n${content.length === 0 ? '（主稿为空）' : content}${versionText}`,
        ),
        details: {
          projectId: project.id,
          title: project.title,
          stage: project.stage,
          charCount: script.charCount,
          versionCount: versions.length,
        },
      };
    },
  };
}

export const createProjectSchema = obj({
  title: str({ description: '项目标题，尽量具体，如「冬季门店引流口播」' }),
  accountId: opt(str({ description: '可选：关联的账号 ID' })),
  goal: opt(str({ description: '可选：项目目标，如「引流到店」' })),
});

export function createCreateProjectTool(
  services: ToolServices,
): AgentTool<typeof createProjectSchema> {
  return {
    name: 'create_project',
    label: '新建项目',
    description:
      '直接创建新项目并落盘项目文件夹（含 script.md、versions/、media/、exports/）。只需标题即可创建，账号与目标可选。',
    parameters: createProjectSchema,
    execute: async (_toolCallId: string, params: AgentToolParams<typeof createProjectSchema>) => {
      const project = await services.projects.create({
        title: params.title,
        ...(params.accountId === undefined ? {} : { accountId: params.accountId }),
        ...(params.goal === undefined ? {} : { goal: params.goal }),
      });
      return {
        content: textContent(
          `已创建项目「${project.title}」：${project.id}\n文件夹：projects/${project.folderRelPath}\n下一步可以直接写稿，或调用 save_script_version 保存生成内容。`,
        ),
        details: {
          projectId: project.id,
          title: project.title,
          folderRelPath: project.folderRelPath,
        },
      };
    },
  };
}

export const saveScriptVersionSchema = obj({
  projectId: str({ description: '项目 ID' }),
  content: str({ description: '要保存的完整稿件内容（Markdown）' }),
  label: str({ description: '版本标签，如「故事切入版」「去AI味重写」' }),
  origin: opt(str({ description: '可选：ai | deai | human | import，默认 ai' })),
});

export function createSaveScriptVersionTool(
  services: ToolServices,
): AgentTool<typeof saveScriptVersionSchema> {
  return {
    name: 'save_script_version',
    label: '保存稿件版本',
    description:
      '把稿件保存为项目的新历史版本（versions/ 目录），不覆盖主稿。用户可在界面点击「应用到主稿」后再写入 script.md。',
    parameters: saveScriptVersionSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof saveScriptVersionSchema>,
    ) => {
      const origin =
        params.origin === 'human' || params.origin === 'deai' || params.origin === 'import'
          ? params.origin
          : 'ai';
      const version = await services.projects.saveVersionOnly(params.projectId, {
        content: params.content,
        label: params.label,
        origin,
      });
      const applyAction: CopilotApplyAction = {
        kind: 'apply_script',
        projectId: params.projectId,
        versionRelPath: version.relPath,
        label: version.label,
        charCount: version.charCount,
      };
      return {
        content: textContent(
          `已保存版本「${version.label}」（${version.charCount} 字）到 ${version.relPath}。主稿未改动，用户可在界面选择「应用到主稿」。`,
        ),
        details: { version, applyAction },
      };
    },
  };
}

export const listAccountsSchema = obj({});

export function createListAccountsTool(
  services: ToolServices,
): AgentTool<typeof listAccountsSchema> {
  return {
    name: 'list_accounts',
    label: '查看账号列表',
    description: '列出工作区内的账号与人设（名称、模式、定位、语气），用于写稿时注入人设上下文。',
    parameters: listAccountsSchema,
    execute: async () => {
      const accounts = services.accounts.list();
      const text =
        accounts.length === 0
          ? '当前还没有账号。可以直接写稿，账号人设是可选增强项。'
          : accounts
              .map(
                (account) =>
                  `- ${account.name}（ID：${account.id}｜模式：${account.mode}｜定位：${account.roleDesc.length > 0 ? account.roleDesc : '未填写'}｜语气：${account.toneStyle.length > 0 ? account.toneStyle : '未填写'}）`,
              )
              .join('\n');
      return {
        content: textContent(text),
        details: { count: accounts.length },
      };
    },
  };
}

export function createCopilotTools(services: ToolServices) {
  return [
    createListProjectsTool(services),
    createGetProjectScriptTool(services),
    createCreateProjectTool(services),
    createSaveScriptVersionTool(services),
    createListAccountsTool(services),
    createSearchReferencesTool(services),
    createImportReferenceTextTool(services),
    createDeconstructReferenceTool(services),
    createGenerateScriptVariantsTool(services),
    createDeaiRewriteScriptTool(services),
    createGeneratePrepDocsTool(services),
    createTranscribeMediaTool(services),
    createGenerateCoverImageTool(services),
    createPlanVideoEditTool(services),
    createExportJianyingDraftTool(services),
    createFormatWechatArticleTool(services),
    createPlatformExportPackTool(services),
    createAnalyzePublishReviewTool(services),
    createResolveShareLinkTool(services),
    createGetDeepBreakdownTool(services),
    createScanComplianceTool(services),
    createScoreViralTool(services),
    createCreateCardDeckTool(services),
    createListFrameworksTool(services),
    createGenerateFromFrameworkTool(services),
    createListTrackedCreatorsTool(services),
    createCompareCreatorsTool(services),
    createSearchWebTool(services),
    createFetchWebPageTool(services),
    createListHotspotsTool(services),
    createRefreshHotspotsTool(services),
    createMaitianDoctorTool(services),
  ] as const;
}

export type CopilotTools = ReturnType<typeof createCopilotTools>;
