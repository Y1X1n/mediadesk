import type { PublishRecordDto } from '../../shared/types';

interface PublicationFollowUpModel {
  coldStartRecord: PublishRecordDto;
  coldChecks: Record<string, boolean>;
  toggleColdCheck: (key: string, checked: boolean) => void;
}

export function PublicationFollowUp({ model }: { model: PublicationFollowUpModel }) {
  const { coldStartRecord, coldChecks, toggleColdCheck } = model;
  return (
    <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-coldstart">
          <details className="card-body">
            <summary className="card-title">发布后 2 小时 · 跟进清单</summary>
            <div className="row-between">
              <span className="text-xs muted">建议根据实际反馈调整</span>
              <span className="text-xs muted">
                {coldStartRecord.projectTitle} · {coldStartRecord.platform}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {(
                [
                  ['freeze', '学习期内不动标题/封面/正文（前 50 个互动转化内只回评论）'],
                  ['reply', '发布后 30 分钟内回复前排评论'],
                  ['pin', '置顶一条引导讨论（提问或补充信息）'],
                  ['data1h', '1 小时后看首轮数据：播放 / 完播 / 互动'],
                  ['data24h', '24 小时复盘，决定是否改标题封面或继续沿用'],
                ] as Array<[string, string]>
              ).map(([key, label]) => (
                <label key={key} className="text-sm row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid={`coldstart-${key}`}
                    checked={coldChecks[key] === true}
                    onChange={(event) => toggleColdCheck(key, event.target.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </details>
        </section>
  );
}
