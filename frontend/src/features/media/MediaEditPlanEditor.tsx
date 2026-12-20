import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { EditPlanDto, MediaAssetDto } from '../../shared/types';
import type { MediaTab, PlanClipDraft } from './mediaContracts';


interface MediaEditPlanEditorModel {
  busy: string | null;
  transcribing: string | null;
  planReadError: string;
  setPlanFetch: React.Dispatch<React.SetStateAction<number>>;
  planDirty: boolean;
  resetPlan: () => void;
  selected: MediaAssetDto;
  dirty: boolean;
  runPlan: () => void;
  setTab: React.Dispatch<React.SetStateAction<MediaTab>>;
  plan: PlanClipDraft[] | null;
  planSynopsis: string;
  assets: MediaAssetDto[];
  revisePlan: (next: PlanClipDraft[], synopsis?: string) => void;
  formatCueTime: (ms: number) => string;
  moveClip: (index: number, direction: 1 | -1) => void;
  savePlanAdjustments: () => Promise<EditPlanDto | null>;
}

export function MediaEditPlanEditor({ model }: { model: MediaEditPlanEditorModel }) {
  const { busy, transcribing, planReadError, setPlanFetch, planDirty, resetPlan, selected, dirty, runPlan, setTab, plan, planSynopsis, assets, revisePlan, formatCueTime, moveClip, savePlanAdjustments } = model;
  return (
    <fieldset
                    className="edit-panel"
                    data-testid="edit-panel"
                    disabled={!!busy || transcribing !== null}
                  >
                    {planReadError && (
                      <div role="alert" className="cc-notice danger">
                        {planReadError}{' '}
                        <Button size="sm" onClick={() => setPlanFetch((x) => x + 1)}>
                          重试读取
                        </Button>
                      </div>
                    )}
                    {planDirty && (
                      <div className="cc-notice" role="status">
                        剪辑调整仅在本窗口保留，请及时保存。
                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={resetPlan}>
                          放弃调整
                        </Button>
                      </div>
                    )}
                    <div className="row">
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="edit-plan"
                        disabled={!!busy || !!planReadError || !selected.asr?.length || dirty}
                        onClick={runPlan}
                      >
                        按原始字幕编排
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setTab('subtitle')}>
                        查看原始字幕
                      </Button>
                    </div>
                    <p className="text-xs muted">
                      在本地筛选和调整片段顺序，保存为 edit_plan.json。计划与 ChatCut
                      时间线相互独立，不会直接改变成片。
                    </p>
                    {plan === null ? (
                      <EmptyState
                        icon="film"
                        title="还没有剪辑计划"
                        description="选择有原始字幕的素材，即可编排片段。当前 Go 版不支持 AI 自动重排。"
                      />
                    ) : (
                      <div className="plan-panel">
                        <div className="text-sm">{planSynopsis}</div>
                        <div className="text-xs muted">
                          预计{' '}
                          {Math.round(
                            plan
                              .filter((clip) => clip.included)
                              .reduce((sum, clip) => sum + (clip.endMs - clip.startMs), 0) / 1000,
                          )}{' '}
                          秒 · 保留 {plan.filter((clip) => clip.included).length} / {plan.length} 段
                        </div>
                        <table className="cue-table">
                          <thead>
                            <tr>
                              <th style={{ width: 44 }}>保留</th>
                              <th style={{ width: 60 }}>顺序</th>
                              <th>片段</th>
                              <th>保留原因</th>
                              <th style={{ width: 88 }}>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {plan.map((clip, index) => {
                              const asset = assets.find((item) => item.id === clip.assetId);
                              return (
                                <tr key={`${clip.assetId}-${index}`}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      aria-label={'保留片段 ' + (index + 1)}
                                      checked={clip.included}
                                      onChange={(event) => {
                                        const next = [...plan];
                                        next[index] = {
                                          ...clip,
                                          included: event.target.checked,
                                        };
                                        revisePlan(next);
                                      }}
                                    />
                                  </td>
                                  <td>{index + 1}</td>
                                  <td>
                                    <div className="text-xs">
                                      {asset?.filename ?? clip.assetId} ·{' '}
                                      {formatCueTime(clip.startMs)} → {formatCueTime(clip.endMs)}
                                    </div>
                                    <div className="text-xs muted">{clip.text}</div>
                                  </td>
                                  <td className="text-xs muted">{clip.reason}</td>
                                  <td>
                                    <div className="row">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={'上移片段 ' + (index + 1)}
                                        disabled={index === 0}
                                        onClick={() => moveClip(index, -1)}
                                      >
                                        ↑
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={'下移片段 ' + (index + 1)}
                                        disabled={index === plan.length - 1}
                                        onClick={() => moveClip(index, 1)}
                                      >
                                        ↓
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={!planDirty || !!busy}
                          onClick={() => void savePlanAdjustments()}
                        >
                          保存剪辑调整
                        </Button>
                      </div>
                    )}
                  </fieldset>
  );
}
