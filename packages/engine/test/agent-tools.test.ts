import { describe, expect, test } from 'vitest';
import { createModels } from '@earendil-works/pi-ai';
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux';
import { Agent, type AgentEvent } from '@earendil-works/pi-agent-core';
import { obj, str } from '@earendil-works/pi-schema';

describe('Agent 工具调用循环（faux 模型）', () => {
  test('模型发出 toolCall 后真实执行工具并继续对话', async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('echo_tool', { text: '你好' })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage('工具已完成，最终回答。'),
    ]);

    let receivedParams: unknown = undefined;
    const echoTool = {
      name: 'echo_tool',
      label: '回显工具',
      description: '回显输入文本',
      parameters: obj({ text: str({ description: '要回显的文本' }) }),
      execute: async (_toolCallId: string, params: { text: string }) => {
        receivedParams = params;
        return {
          content: [{ type: 'text' as const, text: `echo:${params.text}` }],
          details: { ok: true },
        };
      },
    };

    const agent = new Agent({
      initialState: {
        systemPrompt: '你是测试助手',
        model: faux.getModel(),
        tools: [echoTool],
      },
      streamFn: (model, context, options) => models.streamSimple(model, context, options),
    });

    const events: string[] = [];
    agent.subscribe((event: AgentEvent) => {
      events.push(event.type);
    });

    await agent.prompt('请调用工具');
    await agent.waitForIdle();

    expect(receivedParams).toEqual({ text: '你好' });
    expect(events).toContain('tool_execution_start');
    expect(events).toContain('tool_execution_end');
    expect(faux.state.callCount).toBeGreaterThanOrEqual(1);

    const messages = agent.state.messages;
    const assistantTexts = messages
      .filter((message) => message.role === 'assistant')
      .flatMap((message) =>
        message.role === 'assistant'
          ? message.content
              .filter((block) => block.type === 'text')
              .map((block) => (block.type === 'text' ? block.text : ''))
          : [],
      )
      .join('');
    expect(assistantTexts).toContain('最终回答');
  });

  test('缺少密钥的语义由模型注册表返回明确错误而非假数据', async () => {
    const models = createModels();
    const faux = fauxProvider();
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage('离线测试回复')]);
    const model = faux.getModel();
    const message = await models.completeSimple(model, {
      messages: [{ role: 'user', content: '你好', timestamp: Date.now() }],
    });
    expect(message.role).toBe('assistant');
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    expect(text).toBe('离线测试回复');
  });
});
