import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { AsrInfoDto } from '../../shared/types';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function AsrCard(): ReactNode {
  const toast = useToast();
  const [asrInfo, setAsrInfo] = useState<AsrInfoDto | null>(null);
  const [asrMode, setAsrMode] = useState<'deepseek' | 'whisper'>('whisper');
  const [asrBaseUrl, setAsrBaseUrl] = useState('https://api.openai.com');
  const [asrModel, setAsrModel] = useState('whisper-1');
  const [asrKey, setAsrKey] = useState('');
  const [savingAsr, setSavingAsr] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.settings.asrTools());
        setAsrInfo(info);
        setAsrMode(info.mode);
        setAsrBaseUrl(info.baseUrl);
        setAsrModel(info.model);
      } catch {
        setAsrInfo(null);
      }
    })();
  }, []);

  return (
    <>
          <section className="card">
            <div className="card-header">
              <span className="card-title">语音转写（ASR，可选）</span>
              <span className={`badge${asrInfo?.keyConfigured === true ? ' is-success' : ''}`}>
                {asrInfo?.keyConfigured === true ? '密钥已配置' : '密钥未配置'}
              </span>
            </div>
            <div
              className="card-body"
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="form-grid">
                <div className="field">
                  <label className="field-label" htmlFor="asr-mode">
                    转写方式
                  </label>
                  <select
                    id="asr-mode"
                    className="select"
                    value={asrMode}
                    onChange={(event) => {
                      const value = event.target.value === 'deepseek' ? 'deepseek' : 'whisper';
                      setAsrMode(value);
                      setAsrBaseUrl(
                        value === 'deepseek'
                          ? 'https://api.deepseek.com'
                          : 'https://api.openai.com',
                      );
                      setAsrModel(value === 'deepseek' ? 'deepseek-asr' : 'whisper-1');
                    }}
                  >
                    <option value="whisper">OpenAI Whisper 兼容接口</option>
                    <option value="deepseek">DeepSeek 云端 ASR</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="asr-model">
                    模型 / 接口名
                  </label>
                  <input
                    id="asr-model"
                    className="input"
                    value={asrModel}
                    onChange={(event) => setAsrModel(event.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="asr-base-url">
                  Base URL
                </label>
                <input
                  id="asr-base-url"
                  className="input"
                  value={asrBaseUrl}
                  onChange={(event) => setAsrBaseUrl(event.target.value)}
                />
                <div className="field-hint">
                  DeepSeek 模式复用 DeepSeek 卡片的 API Key；Whisper 模式使用下方单独保存的密钥
                  （若未填写则回退到 OpenAI 卡片密钥）。
                </div>
              </div>
              <div className="provider-key-row">
                <input
                  className="input"
                  type="password"
                  aria-label="Whisper 兼容接口 API Key（可选）"
                  value={asrKey}
                  placeholder="Whisper 兼容接口 API Key（可选）"
                  onChange={(event) => setAsrKey(event.target.value)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={asrKey.trim().length === 0}
                  onClick={() => {
                    void (async () => {
                      try {
                        await unwrap(window.mediadesk.settings.saveAsrKey(asrKey.trim()));
                        setAsrKey('');
                        const info = await unwrap(window.mediadesk.settings.asrTools());
                        setAsrInfo(info);
                        toast.notify('语音转写密钥已保存到本机文件。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  保存密钥
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={savingAsr}
                  onClick={() => {
                    void (async () => {
                      setSavingAsr(true);
                      try {
                        const info = await unwrap(
                          window.mediadesk.settings.saveAsrTools({
                            mode: asrMode,
                            baseUrl: asrBaseUrl,
                            model: asrModel,
                          }),
                        );
                        setAsrInfo(info);
                        toast.notify('语音转写配置已保存。', 'success');
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      } finally {
                        setSavingAsr(false);
                      }
                    })();
                  }}
                >
                  {savingAsr ? '保存中…' : '保存转写配置'}
                </Button>
              </div>
            </div>
          </section>
    </>
  );
}
