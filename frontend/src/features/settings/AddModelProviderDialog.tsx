import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface AddModelProviderDialogModel {
  setShowCustom: React.Dispatch<React.SetStateAction<boolean>>;
  savingCustom: boolean;
  addCustomProvider: () => Promise<void>;
  customName: string;
  setCustomName: React.Dispatch<React.SetStateAction<string>>;
  customBaseUrl: string;
  setCustomBaseUrl: React.Dispatch<React.SetStateAction<string>>;
  customProtocol: string;
  setCustomProtocol: React.Dispatch<React.SetStateAction<string>>;
  customModels: string;
  setCustomModels: React.Dispatch<React.SetStateAction<string>>;
  customHeaders: string;
  setCustomHeaders: React.Dispatch<React.SetStateAction<string>>;
  customKey: string;
  setCustomKey: React.Dispatch<React.SetStateAction<string>>;
}

export function AddModelProviderDialog({ model }: { model: AddModelProviderDialogModel }) {
  const { setShowCustom, savingCustom, addCustomProvider, customName, setCustomName, customBaseUrl, setCustomBaseUrl, customProtocol, setCustomProtocol, customModels, setCustomModels, customHeaders, setCustomHeaders, customKey, setCustomKey } = model;
  return (
    <Modal
          title="添加自定义 OpenAI 兼容端点"
          onClose={() => {
            setShowCustom(false);
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowCustom(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={savingCustom}
                onClick={() => void addCustomProvider()}
              >
                {savingCustom ? '保存中…' : '添加端点'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">名称</label>
            <input
              className="input"
              aria-label="自定义端点名称" value={customName}
              placeholder="如：团队模型服务"
              onChange={(event) => {
                setCustomName(event.target.value);
              }}
            />
          </div>
          <div className="field">
            <label className="field-label">Base URL</label>
            <input
              className="input"
              aria-label="自定义端点地址" value={customBaseUrl}
              placeholder="https://api.example.com/v1"
              onChange={(event) => {
                setCustomBaseUrl(event.target.value);
              }}
            />
            <div className="field-hint">请核对端点支持的协议，且不要在地址中填写密钥。</div>
          </div>
          <div className="field">
            <label className="field-label">API 协议</label>
            <select
              className="select"
              data-testid="custom-provider-protocol"
              aria-label="自定义端点协议" value={customProtocol}
              onChange={(event) => setCustomProtocol(event.target.value)}
            >
              <option value="openai-completions">OpenAI 兼容</option>
              <option value="anthropic-messages">Anthropic Messages</option>
              <option value="google-generate">Google Gemini</option>
              <option value="codex-responses">OpenAI Responses (Codex)</option>
            </select>
          </div>
          <div className="field">
            <label className="field-label">模型 ID（至少一个，逗号或换行分隔）</label>
            <textarea
              className="textarea"
              rows={3}
              aria-label="可用模型" value={customModels}
              placeholder="deepseek-chat, qwen-max"
              onChange={(event) => {
                setCustomModels(event.target.value);
              }}
            />
          </div>
          <div className="field">
            <label className="field-label">Headers（可选，每行一个 Name: Value）</label>
            <textarea
              className="textarea"
              rows={2}
              data-testid="custom-provider-headers"
              aria-label="额外请求头" value={customHeaders}
              placeholder="如 X-Custom-Flag: on"
              onChange={(event) => setCustomHeaders(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label">API Key（可选，稍后也可填写）</label>
            <input
              className="input"
              type="password"
              aria-label="自定义密钥" value={customKey}
              placeholder="sk-..."
              onChange={(event) => {
                setCustomKey(event.target.value);
              }}
            />
          </div>
        </Modal>
  );
}
