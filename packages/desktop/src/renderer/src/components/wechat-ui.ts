import type {
  WechatArticlePreviewDto,
  WechatCredentialStatusDto,
  WechatPublishProgressDto,
  WechatPublishResultDto,
  UiError,
} from '../../../shared/ipc';

export interface WechatButtonState {
  draftDisabled: boolean;
  publishDisabled: boolean;
  reason: string | null;
}

/** 发布按钮可用性：无凭据/无草稿/进行中一律禁用，成功发布后禁止重复提交。 */
export function deriveWechatButtons(input: {
  credential: WechatCredentialStatusDto | null;
  article: WechatArticlePreviewDto | null;
  busy: boolean;
}): WechatButtonState {
  if (input.credential === null || !input.credential.configured) {
    return {
      draftDisabled: true,
      publishDisabled: true,
      reason: '未配置公众号凭据（AppID/AppSecret），发布按钮已禁用',
    };
  }
  if (input.article === null) {
    return {
      draftDisabled: true,
      publishDisabled: true,
      reason: '尚未生成公众号草稿',
    };
  }
  if (input.credential.status !== 'connected') {
    return {
      draftDisabled: false,
      publishDisabled: true,
      reason: '账号未验证或凭据未确认：仅可保存草稿/手工发布',
    };
  }
  if (input.busy) {
    return {
      draftDisabled: true,
      publishDisabled: true,
      reason: '发布进行中，请稍候',
    };
  }
  if (input.article.status === 'ready') {
    return {
      draftDisabled: false,
      publishDisabled: true,
      reason: '已发布成功，重复点击不会再次提交',
    };
  }
  return { draftDisabled: false, publishDisabled: false, reason: null };
}

/** 回读校验清单：图片 N/N、封面、草稿、发布状态。 */
export function describeWechatReadback(result: WechatPublishResultDto): string[] {
  const lines = [
    `图片 ${String(result.images.uploaded)}/${String(result.images.total)} 已转存${result.images.external > 0 ? `（外链 ${String(result.images.external)} 张未转存）` : ''}`,
    result.coverUploaded ? '封面已上传' : '封面未上传',
    result.draftPushed ? '草稿已推送' : '草稿待推送',
  ];
  if (result.readback !== null) {
    lines.push(`发布状态：${result.readback.statusLabel}`);
    if (result.readback.articleUrl !== null) {
      lines.push(`发布链接：${result.readback.articleUrl}`);
    }
  } else if (result.published) {
    lines.push('发布状态：已发布');
  }
  if (result.alreadySubmitted) {
    lines.push('命中已有发布记录（未重复提交）');
  }
  return lines;
}

export function wechatErrorMessage(error: UiError): string {
  return error.remediation === undefined || error.remediation.length === 0
    ? `${error.code}：${error.message}`
    : `${error.code}：${error.message}\n修复建议：${error.remediation}`;
}

export interface WechatProgressView {
  label: string;
  percent: number;
}

/** 进度展示：读取 8%，图片按张推进，草稿/发布/回读各占固定区间。 */
export function describeWechatProgress(progress: WechatPublishProgressDto): WechatProgressView {
  const base: Record<WechatPublishProgressDto['step'], number> = {
    read: 8,
    upload_image: 20,
    upload_cover: 45,
    draft: 60,
    publish: 75,
    readback: 90,
    done: 100,
  };
  let percent = base[progress.step];
  if (progress.step === 'upload_image' && progress.total !== undefined && progress.total > 0) {
    percent = 20 + Math.round((Math.min(progress.index ?? 0, progress.total) / progress.total) * 20);
  }
  const suffix =
    progress.step === 'upload_image' && progress.total !== undefined
      ? `（${String(progress.index ?? 0)}/${String(progress.total)}）`
      : '';
  return { label: `${progress.label}${suffix}`, percent };
}
