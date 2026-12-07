import { join } from 'node:path';
import type { Capabilities, RenderManifest } from '@mediadesk/core';
import { requireJianyingExport } from '../capabilities.js';
import { JIANYING_VERSION_UNSUPPORTED, renderError } from '../errors.js';
import { exportJianyingDraft, type JianyingExportResult } from './exporter.js';
import { locateDraftRoot, type DraftLocatorOptions } from './draft-locator.js';
import {
  assertSupportedVersion,
  detectDraftVersion,
  type JianyingCapabilities,
  type JianyingVersionEntry,
  type JianyingVersionInfo,
  type JianyingVersionsFile,
} from './version.js';

export interface JianyingAdapterOptions extends DraftLocatorOptions {
  /** 版本白名单配置（必填；默认关闭时 capabilities 直接返回不可导出）。 */
  versions: JianyingVersionsFile;
  /** 草稿根目录覆盖；缺省按配置/环境变量/平台默认定位。 */
  draftRoot?: string;
  /** 工作区根：用于读取 config/capabilities.json 能力门；与 capabilities 至少提供一个。 */
  root?: string;
  /** 能力覆盖（测试/调用方注入）；提供时不再读盘。 */
  capabilities?: Capabilities;
}

export interface JianyingExportRequest {
  templateDir: string;
  draftName: string;
  manifest: RenderManifest;
  /** 默认取 adapter 配置的草稿根；找不到时抛 MD_JIANYING_DIR_NOT_FOUND。 */
  draftRoot?: string;
  now?: () => Date;
}

/**
 * 剪映适配器：版本探测 + 能力声明 + 草稿导出。
 * 开关关闭或版本未登记时 capabilities().draftExport=false，调用方仅保留 MP4。
 */
export class JianyingAdapter {
  readonly id = 'jianying' as const;
  private readonly options: JianyingAdapterOptions;

  constructor(options: JianyingAdapterOptions) {
    this.options = options;
  }

  get enabled(): boolean {
    return this.options.versions.jianying.enabled;
  }

  /** 读取母版 draft_content.json 版本；不修改任何文件。 */
  async detectVersion(templateDir: string): Promise<JianyingVersionInfo> {
    return detectDraftVersion(join(templateDir, 'draft_content.json'));
  }

  capabilities(templateDir: string): Promise<JianyingCapabilities> {
    const supportedVersions = this.options.versions.jianying.versions.map((entry) => entry.version);
    if (!this.enabled) {
      return Promise.resolve({ draftExport: false, supportedVersions });
    }
    return detectDraftVersion(join(templateDir, 'draft_content.json')).then(
      (info) => {
        try {
          const entry: JianyingVersionEntry = assertSupportedVersion(info, this.options.versions);
          return { draftExport: true, version: entry.version, supportedVersions };
        } catch {
          return { draftExport: false, supportedVersions };
        }
      },
      () => ({ draftExport: false, supportedVersions }),
    );
  }

  async exportDraft(request: JianyingExportRequest): Promise<JianyingExportResult> {
    if (!this.enabled) {
      throw renderError(JIANYING_VERSION_UNSUPPORTED, '剪映草稿导出未开启', {
        remediation: '在 config/jianying_versions.json 设置 jianying.enabled=true 后再导出；否则仅输出 MP4',
        details: { enabled: false, mp4_retained: true },
      });
    }
    // 能力门：默认禁用；关闭时不读母版、不拷贝、不写草稿（零副作用）。
    await requireJianyingExport(
      this.options.root ?? process.cwd(),
      this.options.env ?? process.env,
      this.options.capabilities,
    );
    const draftRoot = request.draftRoot ?? this.options.draftRoot ?? (await locateDraftRoot(this.options)).dir;
    return exportJianyingDraft({
      templateDir: request.templateDir,
      draftRoot,
      draftName: request.draftName,
      versions: this.options.versions,
      manifest: request.manifest,
      ...(request.now === undefined ? {} : { now: request.now }),
    });
  }
}
