import type { ReactNode } from 'react';
import { useState } from 'react';
import type { PlaybookDetailDto, PlaybookTargetDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';

interface Props {
  open: boolean;
  productId?: string;
  target: PlaybookTargetDto | null;
  targetHint: string;
  onClose: () => void;
  onDone: (detail: PlaybookDetailDto, gaps: string[]) => void;
  onOpenSettings: () => void;
}

export function FactExtractDialog({
  open,
  productId,
  target,
  targetHint,
  onClose,
  onDone,
  onOpenSettings,
}: Props): ReactNode {
  const toast = useToast();
  const [rawText, setRawText] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [gaps, setGaps] = useState<string[]>([]);

  if (!open) return null;

  const run = async (): Promise<void> => {
    if (!rawText.trim()) {
      toast.notify('请先粘贴商品详情文案或参数表', 'error');
      return;
    }
    if (!target) {
      onOpenSettings();
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(
        window.mediadesk.agent.extractFacts({
          destination: target.proof,
          rawText: rawText.trim(),
          productId,
          name: name.trim() || undefined,
        }),
      );
      const detail = res.detail as PlaybookDetailDto;
      setGaps(res.unknownGaps ?? []);
      toast.notify(`已提取 ${detail.facts.length} 项事实（均为待确认，请在事实档案逐项核实）`, 'success');
      onDone(detail, res.unknownGaps ?? []);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="v21-modal-scrim" data-testid="fact-extract-dialog">
      <div className="v21-modal" role="dialog" aria-modal="true" aria-label="丢资料一键建商品事实">
        <div className="v21-modal-head">
          <div>
            <h3>丢资料 · 一键 AI 提取商品事实</h3>
            <p className="pb-hint" style={{ margin: '4px 0 0' }}>
              粘贴详情页文案、参数表或口播资料，AI 只整理为待确认事实，不会擅自标为已确认。
            </p>
          </div>
          <button type="button" className="pb-close-btn" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="v21-modal-body">
          {!productId && (
            <label className="v21-field">
              <span>新商品名称（可选，留空由 AI 提炼）</span>
              <input value={name} placeholder="例：40cm 充气圣诞装饰球" onChange={(e) => setName(e.target.value)} data-testid="fact-extract-name" />
            </label>
          )}
          <label className="v21-field">
            <span>粘贴商品文案 / 参数表 / 详情资料</span>
            <textarea
              rows={8}
              value={rawText}
              placeholder="例：直径 40cm，PVC 材质，可悬挂也可独立站立；包装含球体 1 个，气泵不包含需自备……"
              onChange={(e) => setRawText(e.target.value)}
              data-testid="fact-extract-text"
            />
          </label>
          {target ? (
            <div className="pb-ai-meta">
              AI 接收方：<strong>{target.name} · {target.model}</strong>（仅发送上方资料与商品必要字段）
            </div>
          ) : (
            <div className="pb-issue-box">{targetHint || '尚未配置在线模型，请先到设置选择分析模型。'}</div>
          )}
          {gaps.length > 0 && (
            <div className="pb-issue-box" data-testid="fact-extract-gaps">
              <strong>仍需人工确认的缺口：</strong>
              {gaps.map((g) => (
                <div key={g}>• {g}</div>
              ))}
            </div>
          )}
        </div>
        <div className="v21-modal-foot">
          <Button variant="ghost" size="sm" onClick={onClose}>
            关闭
          </Button>
          {target ? (
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void run()} data-testid="fact-extract-submit">
              {busy ? 'AI 提取中…' : '确认发送 · AI 提取事实'}
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={onOpenSettings}>
              前往模型设置
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
