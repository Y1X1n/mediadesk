import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { McpInfoDto } from '../../shared/types';
import { Button } from '../ui/Button';
import { Icon } from '../Icons';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function McpCard(): ReactNode {
  const toast = useToast();
  const [mcpInfo, setMcpInfo] = useState<McpInfoDto | null>(null);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [mcpPort, setMcpPort] = useState('18765');
  const [savingMcp, setSavingMcp] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const mcp = await unwrap(window.mediadesk.settings.mcpInfo());
        setMcpInfo(mcp);
        setMcpEnabled(mcp.enabled);
        setMcpPort(String(mcp.port));
      } catch {
        setMcpInfo(null);
      }
    })();
  }, []);

  return (
    <>
          <section className="card">
            <div className="card-header">
              <span className="card-title">本地 MCP Server（可选）</span>
              <span className={`badge${mcpInfo?.running === true ? ' is-success' : ''}`}>
                {mcpInfo?.running === true
                  ? `运行中 · 127.0.0.1:${mcpInfo.actualPort ?? mcpInfo.port}`
                  : '未运行'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row" style={{ paddingTop: 0 }}>
                <div>
                  <div className="settings-row-label">启用 127.0.0.1 本地 MCP 接入</div>
                  <div className="settings-row-desc">
                    向外部 AI 客户端暴露 8
                    个真实工具：素材、选题、拆解、项目、稿件、草稿版本与贴图。
                    仅监听本机回环地址，所有请求必须携带 Bearer Token。
                  </div>
                </div>
                <label className="row" style={{ flexShrink: 0 }}>
                  <input
                    type="checkbox"
                    data-testid="mcp-enabled"
                    checked={mcpEnabled}
                    onChange={(event) => setMcpEnabled(event.target.checked)}
                  />
                  <span className="text-xs">
                    {mcpInfo?.tokenConfigured === true ? 'Token 已生成' : '首次启用自动生成'}
                  </span>
                </label>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="mcp-port">
                    端口（1024-65535）
                  </label>
                  <input
                    id="mcp-port"
                    className="input"
                    data-testid="mcp-port"
                    value={mcpPort}
                    onChange={(event) => setMcpPort(event.target.value)}
                  />
                </div>
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="mcp-save"
                    disabled={savingMcp}
                    onClick={() => {
                      void (async () => {
                        setSavingMcp(true);
                        try {
                          const info = await unwrap(
                            window.mediadesk.settings.saveMcp({
                              enabled: mcpEnabled,
                              port: Number(mcpPort),
                            }),
                          );
                          setMcpInfo(info);
                          setMcpEnabled(info.enabled);
                          setMcpPort(String(info.port));
                          toast.notify(
                            info.running ? 'MCP Server 已启动。' : 'MCP Server 已关闭。',
                            'success',
                          );
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        } finally {
                          setSavingMcp(false);
                        }
                      })();
                    }}
                  >
                    {savingMcp ? '保存中…' : '保存并应用'}
                  </Button>
                </div>
              </div>
              <div className="provider-key-row">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="mcp-rotate"
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.rotateMcpToken());
                        setMcpInfo(await unwrap(window.mediadesk.settings.mcpInfo()));
                        toast.notify(`MCP Token 已重置：${result.maskedKey}`, 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  重置 Token
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="mcp-copy"
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.copyMcpConfig());
                        toast.notify('MCP 客户端 JSON 已复制到剪贴板。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  复制客户端 JSON
                </Button>
                <span className="text-xs muted">
                  复制内容含明文 Token，仅写入本机剪贴板，请勿外发。
                </span>
              </div>
            </div>
          </section>
    </>
  );
}
