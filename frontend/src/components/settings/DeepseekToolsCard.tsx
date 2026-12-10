import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { DeepseekToolsInfoDto } from '../../shared/types';
import { Button } from '../ui/Button';
import { Icon } from '../Icons';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function DeepseekToolsCard(): ReactNode {
  const toast = useToast();
  const [deepseekTools, setDeepseekTools] = useState<DeepseekToolsInfoDto | null>(null);
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState('https://api.deepseek.com');
  const [deepseekEnabled, setDeepseekEnabled] = useState(false);
  const [savingDeepseek, setSavingDeepseek] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.settings.deepseekTools());
        setDeepseekTools(info);
        setDeepseekEnabled(info.enabled);
        setDeepseekBaseUrl(info.baseUrl);
      } catch {
        setDeepseekTools(null);
      }
    })();
  }, []);

  return (
    <>
          <section className="card">
            <div className="card-header">
              <span className="card-title">DeepSeek 工具能力（可选）</span>
              <Button
                variant="primary"
                size="sm"
                disabled={savingDeepseek}
                onClick={() => {
                  void (async () => {
                    setSavingDeepseek(true);
                    try {
                      const info = await unwrap(
                        window.mediadesk.settings.saveDeepseekTools({
                          enabled: deepseekEnabled,
                          baseUrl: deepseekBaseUrl,
                        }),
                      );
                      setDeepseekTools(info);
                      toast.notify('DeepSeek 工具配置已保存。', 'success');
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    } finally {
                      setSavingDeepseek(false);
                    }
                  })();
                }}
              >
                {savingDeepseek ? '保存中…' : '保存工具配置'}
              </Button>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row" style={{ paddingTop: 0 }}>
                <div>
                  <div className="settings-row-label">启用 DeepSeek 联网搜索 / 抓取 / 转写工具</div>
                  <div className="settings-row-desc">
                    复用 DeepSeek 卡片的 API Key，用于选题搜索、网页抓取正文与后续语音转写。
                  </div>
                </div>
                <label className="row" style={{ flexShrink: 0 }}>
                  <input
                    type="checkbox"
                    checked={deepseekEnabled}
                    onChange={(event) => setDeepseekEnabled(event.target.checked)}
                  />
                  <span className="text-xs">
                    {deepseekTools?.keyConfigured === true ? '密钥已配置' : '密钥未配置'}
                  </span>
                </label>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="deepseek-base-url">
                  DeepSeek 工具 Base URL
                </label>
                <input
                  id="deepseek-base-url"
                  className="input"
                  value={deepseekBaseUrl}
                  onChange={(event) => setDeepseekBaseUrl(event.target.value)}
                />
                <div className="field-hint">
                  默认 https://api.deepseek.com；仅在需要自定义网关时修改。
                </div>
              </div>
            </div>
          </section>
    </>
  );
}
