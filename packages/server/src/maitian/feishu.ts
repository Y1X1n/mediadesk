import { MediaDeskError } from '../infra/errors.js';
import { assertSafeUrl } from '../infra/ssrf.js';
import { logger } from '../infra/logger.js';

export interface FeishuInfo {
  configured: boolean;
  maskedWebhook: string;
}

export function maskWebhook(webhook: string): string {
  if (webhook.length === 0) {
    return '';
  }
  try {
    const url = new URL(webhook);
    const tail = url.pathname.slice(-6);
    return `${url.origin}/…/${tail}`;
  } catch {
    return '已配置（格式无法解析）';
  }
}

export function buildFeishuCard(input: {
  title: string;
  lines: string[];
  template?: 'blue' | 'green' | 'red' | 'orange' | 'grey';
}): Record<string, unknown> {
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: input.template ?? 'blue',
        title: { tag: 'plain_text', content: input.title },
      },
      elements: [
        {
          tag: 'div',
          text: { tag: 'lark_md', content: input.lines.join('\n') },
        },
        {
          tag: 'note',
          elements: [{ tag: 'plain_text', content: 'MediaDesk · 本地编导工作台' }],
        },
      ],
    },
  };
}

export class FeishuNotifier {
  constructor(
    private readonly getWebhook: () => Promise<string | undefined>,
    private readonly saveWebhook: (webhook: string) => Promise<void>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async info(): Promise<FeishuInfo> {
    const webhook = await this.getWebhook();
    return {
      configured: webhook !== undefined && webhook.trim().length > 0,
      maskedWebhook: webhook === undefined ? '' : maskWebhook(webhook),
    };
  }

  async save(webhook: string): Promise<FeishuInfo> {
    const trimmed = webhook.trim();
    if (trimmed.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '飞书 Webhook 不能为空。');
    }
    const url = await assertSafeUrl(trimmed);
    if (url.protocol !== 'https:') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '飞书 Webhook 必须使用 https。');
    }
    await this.saveWebhook(trimmed);
    return this.info();
  }

  async test(): Promise<{ sent: boolean; message: string }> {
    const card = buildFeishuCard({
      title: 'MediaDesk 飞书通知测试',
      lines: ['连接成功：复盘与掉线提醒将推送到本群。', `时间：${new Date().toISOString()}`],
      template: 'green',
    });
    await this.post(card);
    return { sent: true, message: '测试卡片已发送。' };
  }

  async sendCard(input: {
    title: string;
    lines: string[];
    template?: 'blue' | 'green' | 'red' | 'orange' | 'grey';
  }): Promise<boolean> {
    const webhook = await this.getWebhook();
    if (webhook === undefined || webhook.trim().length === 0) {
      return false;
    }
    await this.post(buildFeishuCard(input));
    return true;
  }

  private async post(payload: Record<string, unknown>): Promise<void> {
    const webhook = await this.getWebhook();
    if (webhook === undefined || webhook.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', '尚未配置飞书 Webhook。');
    }
    const url = await assertSafeUrl(webhook);
    const response = await this.fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `飞书 Webhook 返回 HTTP ${response.status}（${maskWebhook(webhook)}）`,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const code =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)['code']
        : undefined;
    if (typeof code === 'number' && code !== 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `飞书机器人拒绝发送：code=${code}（${maskWebhook(webhook)}）`,
      );
    }
    logger.info('飞书卡片已发送', { webhook: maskWebhook(webhook) });
  }
}
