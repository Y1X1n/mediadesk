import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

/**
 * I1 唯一业务工具：仅返回固定 ok，不写文件、不联网、不调用模型。
 * 参数为空对象，符合 TypeBox + pi schema 校验。
 */
export const mdeskPingTool = defineTool({
  name: 'mdesk_ping',
  label: 'MediaDesk Ping',
  description: 'MediaDesk 扩展健康检查，固定返回 { ok: true }。',
  promptSnippet: 'Check that the MediaDesk extension is loaded',
  promptGuidelines: ['Use mdesk_ping only to verify that the MediaDesk extension is active.'],
  parameters: Type.Object({}),
  async execute(_toolCallId, _params, signal) {
    if (signal?.aborted === true) {
      throw new Error('mdesk_ping aborted');
    }
    return {
      content: [{ type: 'text', text: 'pong' }],
      details: { ok: true },
    };
  },
});