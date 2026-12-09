import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface McpServerOptions {
  tools: McpToolDefinition[];
  getToken: () => Promise<string | undefined>;
  setToken: (token: string) => Promise<void>;
}

export interface McpStatus {
  running: boolean;
  port: number | null;
}

const MAX_BODY_BYTES = 1024 * 1024;

function jsonRpcError(code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id: null, error: { code, message } };
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体超过 1MB。'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', (error) => reject(error));
  });
}

function tokenMatches(expected: string, provided: string): boolean {
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(provided, 'utf8');
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  return timingSafeEqual(left, right);
}

/** 可选本地 MCP Streamable HTTP Server：仅监听 127.0.0.1，强 Bearer Token 校验。 */
export class LocalMcpServer {
  private server: Server | null = null;
  private port: number | null = null;

  constructor(private readonly options: McpServerOptions) {}

  async start(port: number): Promise<{ port: number; token: string }> {
    if (this.server !== null) {
      return { port: this.port ?? port, token: (await this.options.getToken()) ?? '' };
    }
    let token = await this.options.getToken();
    if (token === undefined || token.length === 0) {
      token = randomBytes(24).toString('hex');
      await this.options.setToken(token);
    }
    const server = createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    this.port = address !== null && typeof address === 'object' ? address.port : port;
    this.server = server;
    return { port: this.port, token };
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.port = null;
    if (server === null) {
      return;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  status(): McpStatus {
    return { running: this.server !== null, port: this.port };
  }

  async rotateToken(): Promise<string> {
    const token = randomBytes(24).toString('hex');
    await this.options.setToken(token);
    return token;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (request.method !== 'POST' || request.url !== '/mcp') {
        sendJson(response, 405, jsonRpcError(-32600, '仅支持 POST /mcp。'));
        return;
      }
      const expected = await this.options.getToken();
      const header = request.headers.authorization ?? '';
      const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (expected === undefined || expected.length === 0 || !tokenMatches(expected, provided)) {
        response.setHeader('WWW-Authenticate', 'Bearer realm="mediadesk-mcp"');
        response.writeHead(401, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(jsonRpcError(-32001, 'Unauthorized')));
        return;
      }
      const raw = await readBody(request);
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        sendJson(response, 400, jsonRpcError(-32700, 'JSON 解析失败。'));
        return;
      }
      if (typeof payload !== 'object' || payload === null) {
        sendJson(response, 400, jsonRpcError(-32600, '请求必须是 JSON-RPC 对象。'));
        return;
      }
      const message = payload as Record<string, unknown>;
      const id = message['id'] ?? null;
      const method = typeof message['method'] === 'string' ? message['method'] : '';
      const params =
        typeof message['params'] === 'object' && message['params'] !== null
          ? (message['params'] as Record<string, unknown>)
          : {};
      const reply = (result: unknown): void => {
        sendJson(response, 200, { jsonrpc: '2.0', id, result });
      };
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        response.writeHead(202);
        response.end();
        return;
      }
      if (method === 'initialize') {
        reply({
          protocolVersion:
            typeof params['protocolVersion'] === 'string'
              ? params['protocolVersion']
              : '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'mediadesk-mcp', version: '5.0.0' },
        });
        return;
      }
      if (method === 'ping') {
        reply({});
        return;
      }
      if (method === 'tools/list') {
        reply({
          tools: this.options.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
          })),
        });
        return;
      }
      if (method === 'tools/call') {
        const name = typeof params['name'] === 'string' ? params['name'] : '';
        const args =
          typeof params['arguments'] === 'object' && params['arguments'] !== null
            ? (params['arguments'] as Record<string, unknown>)
            : {};
        const tool = this.options.tools.find((entry) => entry.name === name);
        if (tool === undefined) {
          sendJson(response, 200, {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `未知工具：${name}` },
          });
          return;
        }
        try {
          const result = await tool.handler(args);
          reply({
            content: [{ type: 'text', text: JSON.stringify(result) }],
            isError: false,
          });
        } catch (error) {
          reply({
            content: [
              {
                type: 'text',
                text: error instanceof Error ? error.message : '工具执行失败。',
              },
            ],
            isError: true,
          });
        }
        return;
      }
      sendJson(response, 200, {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `不支持的方法：${method}` },
      });
    } catch (error) {
      sendJson(
        response,
        500,
        jsonRpcError(-32603, error instanceof Error ? error.message : '内部错误'),
      );
    }
  }
}
