import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { Icon } from '../Icons';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function FeishuCard(): ReactNode {
  const toast = useToast();
  const [feishuWebhook, setFeishuWebhook] = useState('');
  const [savingFeishu, setSavingFeishu] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const feishu = await unwrap(window.mediadesk.settings.feishuInfo());
        setFeishuWebhook(feishu.webhook);
      } catch {
        setFeishuWebhook('');
      }
    })();
  }, []);

  return (
    <>
          <section className="card">
            <div className="card-header">
              <span className="card-title">飞书通知（可选）</span>
              <span className={`badge${feishuWebhook ? ' is-success' : ''}`}>
                {feishuWebhook ? '已配置' : '未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="settings-row-desc">
                调度采集完成、发布后第 1/3/7 天复盘与周一早上的周报会以飞书卡片推送到群机器人。
                留空则不发送。Webhook 仅接受 open.feishu.cn 的 https 地址。
              </div>
              <label className="field-label" htmlFor="feishu-webhook">
                飞书群机器人 Webhook
                <input
                  id="feishu-webhook"
                  data-testid="feishu-webhook"
                  className="text-input"
                  type="password"
                  placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/…"
                  value={feishuWebhook}
                  onChange={(event) => setFeishuWebhook(event.target.value)}
                />
              </label>
              <div className="row">
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="feishu-save"
                  disabled={savingFeishu}
                  onClick={() => {
                    void (async () => {
                      setSavingFeishu(true);
                      try {
                        const saved = await unwrap(
                          window.mediadesk.settings.saveFeishu({ webhook: feishuWebhook }),
                        );
                        setFeishuWebhook(saved.webhook);
                        toast.notify('飞书通知配置已保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      } finally {
                        setSavingFeishu(false);
                      }
                    })();
                  }}
                >
                  保存
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={savingFeishu}
                  onClick={() => {
                    void (async () => {
                      try {
                        const result = await unwrap(window.mediadesk.settings.testFeishu());
                        if (result.ok) toast.notify('测试消息已发送到飞书群。', 'success');
                        else toast.notify(result.error ?? '测试发送失败。', 'error');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  发送测试
                </Button>
              </div>
            </div>
          </section>
    </>
  );
}
