import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';

interface RadarGeneratedDraftDialogModel {
  viralResult: { projectId: string; text: string; storyboard: string; frameworkSource: string; scriptType: string; warnings: string[]; };
  setViralResult: React.Dispatch<React.SetStateAction<{ projectId: string; text: string; storyboard: string; frameworkSource: string; scriptType: string; warnings: string[]; } | null>>;
  openStudio: (projectId: string) => void;
}

export function RadarGeneratedDraftDialog({ model }: { model: RadarGeneratedDraftDialogModel }) {
  const { viralResult, setViralResult, openStudio } = model;
  return (
    <Modal
          title={`爆款文案已生成 · ${viralResult.scriptType === 'direct' ? '强钩子口播' : '种草视频'}`}
          onClose={() => setViralResult(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setViralResult(null)}>
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="viral-open-studio"
                onClick={() => {
                  const projectId = viralResult.projectId;
                  setViralResult(null);
                  openStudio(projectId);
                }}
              >
                打开创作室修改
              </Button>
            </>
          }
        >
          {viralResult.warnings.length > 0 ? (
            <div className="text-xs" style={{ color: 'var(--md-warn)', marginBottom: 8 }}>
              {viralResult.warnings.map((w) => (
                <div key={w}>⚠ {w}</div>
              ))}
            </div>
          ) : null}
          <div className="text-xs muted" style={{ marginBottom: 6 }}>
            框架来源：{viralResult.frameworkSource === 'deep' ? '深度拆解' : viralResult.frameworkSource === 'deconstruct' ? '简单拆解' : '通用爆款公式'}
          </div>
          <pre className="text-sm" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }} data-testid="viral-script-text">
            {viralResult.text}
          </pre>
          {viralResult.storyboard ? (
            <>
              <div className="section-title" style={{ marginTop: 14 }}>分镜表（已存入项目 storyboard.md）</div>
              <pre className="text-xs" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0, overflowX: 'auto' }} data-testid="viral-storyboard">
                {viralResult.storyboard}
              </pre>
            </>
          ) : null}
        </Modal>
  );
}
