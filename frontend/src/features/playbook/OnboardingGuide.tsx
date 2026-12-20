import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';

const HIDE_KEY = 'mediadesk.onboarding.v1';

interface StepState {
  title: string;
  hint: string;
  done: boolean;
  actionLabel: string;
  onAction: () => void;
}

export function OnboardingGuide({
  hasModel,
  hasProduct,
  productId,
  refreshKey,
  onOpenSettings,
  onExtractFacts,
  onOpenSourcing,
  onOpenScripts,
}: {
  hasModel: boolean;
  hasProduct: boolean;
  productId: string;
  refreshKey: string;
  onOpenSettings: () => void;
  onExtractFacts: () => void;
  onOpenSourcing: () => void;
  onOpenScripts: () => void;
}): ReactNode {
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === 'hidden');
  const [refTotal, setRefTotal] = useState(0);
  const [refBroken, setRefBroken] = useState(0);
  const [savedScripts, setSavedScripts] = useState(0);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [refs, scripts] = await Promise.all([
          unwrap(window.mediadesk.playbook.listReferences(productId ? { productId } : undefined)),
          unwrap(window.mediadesk.playbook.listScripts(productId ? { productId } : undefined)),
        ]);
        if (!active) return;
        const items = refs.items ?? [];
        setRefTotal(items.length);
        setRefBroken(items.filter((r) => r.breakdown).length);
        setSavedScripts((scripts.items ?? []).filter((s) => s.saveState === 'saved').length);
      } catch {
        if (active) {
          setRefTotal(0);
          setRefBroken(0);
          setSavedScripts(0);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [productId, refreshKey]);

  const steps: StepState[] = [
    {
      title: '配置在线模型',
      hint: hasModel ? '模型已就绪，AI 拆片与写稿可用' : '在设置里填入模型 API，并设为默认',
      done: hasModel,
      actionLabel: '去设置',
      onAction: onOpenSettings,
    },
    {
      title: '建商品事实档案',
      hint: hasProduct ? '档案已建立，记得逐项核对确认事实' : '粘贴商品资料，AI 一键整理成待确认事实',
      done: hasProduct,
      actionLabel: '丢资料建档案',
      onAction: onExtractFacts,
    },
    {
      title: '投参考片并拆片',
      hint: refBroken > 0
        ? `已拆片 ${refBroken}/${refTotal} 条，骨相与语料已入库`
        : refTotal > 0
          ? `已有 ${refTotal} 条参考片，等待 AI 拆片`
          : '用 Chrome 扩展投递，或拖文件进热目录',
      done: refBroken > 0,
      actionLabel: '去找片与拆片',
      onAction: onOpenSourcing,
    },
    {
      title: '定稿脚本 / 裂变变体',
      hint: savedScripts > 0 ? `已定稿 ${savedScripts} 条，成片拖入 cuts-review 即可审片` : '通过底线门禁后保存定稿，优胜母片可裂变 V1–V5',
      done: savedScripts > 0,
      actionLabel: '去分镜脚本台',
      onAction: onOpenScripts,
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;

  const hide = (): void => {
    localStorage.setItem(HIDE_KEY, 'hidden');
    setHidden(true);
  };
  const show = (): void => {
    localStorage.removeItem(HIDE_KEY);
    setHidden(false);
  };

  if (hidden) {
    return (
      <button type="button" className="pb-link-btn v21-onboard-reopen" data-testid="onboarding-reopen" onClick={show}>
        新手引导（{doneCount}/4）
      </button>
    );
  }

  return (
    <section className="pb-section v21-onboard" data-testid="onboarding-guide">
      <div className="v21-onboard-head">
        <strong>新手引导 · 4 步跑通第一条视频</strong>
        <span className="pb-chip tabular-nums">{doneCount}/4</span>
        <Button variant="ghost" size="sm" data-testid="onboarding-hide" onClick={hide}>
          {allDone ? '收起' : '暂不显示'}
        </Button>
      </div>
      {allDone ? (
        <p className="v21-onboard-alldone" role="status">四步已全部完成，日常只需在收件箱批处理即可。</p>
      ) : (
        <ol className="v21-onboard-steps">
          {steps.map((step, idx) => (
            <li key={step.title} className={`v21-onboard-step${step.done ? ' is-done' : ''}`} data-testid={`onboarding-step-${idx + 1}`}>
              <span className="v21-onboard-num">{step.done ? '✓' : idx + 1}</span>
              <div className="v21-onboard-text">
                <strong>{step.title}</strong>
                <span>{step.hint}</span>
              </div>
              {!step.done && (
                <Button variant={idx === doneCount ? 'primary' : 'secondary'} size="sm" onClick={step.onAction}>
                  {step.actionLabel}
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}