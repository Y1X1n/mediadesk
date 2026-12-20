import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { MediaAssetDto, SubtitleCueDto } from '../../shared/types';
import type { CueDraft, MediaTab, OriginalSrt } from './mediaContracts';
import type { OriginalDraft } from './mediaLocalDrafts';

interface OriginalSubtitleEditorModel {
  transcribing: string | null;
  saving: boolean;
  subtitleIssue: string;
  conflict: boolean;
  originalFile: OriginalSrt | null;
  selected: MediaAssetDto;
  dirty: boolean;
  OriginalDownload: ({ result }: { result: OriginalSrt; }) => React.JSX.Element;
  draft: OriginalDraft | undefined;
  formatCueTime: (ms: number) => string;
  updateDraft: (key: string, value?: OriginalDraft | undefined) => void;
  key: string;
  toDrafts: (cues: SubtitleCueDto[]) => CueDraft[];
  versionOf: (asset: MediaAssetDto) => string | undefined;
  setCueState: React.Dispatch<React.SetStateAction<CueDraft[]>>;
  cues: CueDraft[];
  setSubtitleIssue: React.Dispatch<React.SetStateAction<string>>;
  savedNotice: string;
  setTab: React.Dispatch<React.SetStateAction<MediaTab>>;
  refreshAssets: () => Promise<void>;
  addCue: () => void;
  saveSubtitles: () => Promise<void>;
  exportSrt: () => Promise<void>;
  setCues: (items: CueDraft[]) => void;
  mergeCue: (index: number) => void;
  splitCue: (index: number) => void;
}

export function OriginalSubtitleEditor({ model }: { model: OriginalSubtitleEditorModel }) {
  const { transcribing, saving, subtitleIssue, conflict, originalFile, selected, dirty, OriginalDownload, draft, formatCueTime, updateDraft, key, toDrafts, versionOf, setCueState, cues, setSubtitleIssue, savedNotice, setTab, refreshAssets, addCue, saveSubtitles, exportSrt, setCues, mergeCue, splitCue } = model;
  return (
    <fieldset
                    className="subtitle-editor"
                    data-testid="subtitle-editor"
                    disabled={transcribing !== null || saving}
                  >
                    {subtitleIssue && !conflict && (
                      <div role="status" className="cc-notice">
                        {subtitleIssue}
                      </div>
                    )}
                    {originalFile !== null && originalFile.assetId === selected.id && !dirty && (
                      <OriginalDownload key={originalFile.fileName} result={originalFile} />
                    )}
                    {conflict && draft && (
                      <div
                        role="alert"
                        className="cc-notice danger"
                        data-testid="subtitle-conflict"
                      >
                        原始字幕已有新版，下方仍是你的校对稿。核对后再选择，不会自动覆盖。
                        <details style={{ width: '100%', overflowWrap: 'anywhere' }}>
                          <summary>查看已保存的新版（{selected.asr?.length ?? 0} 段）</summary>
                          <div
                            style={{ maxHeight: '10rem', overflow: 'auto', whiteSpace: 'pre-wrap' }}
                          >
                            {(selected.asr ?? [])
                              .map(
                                (c) =>
                                  formatCueTime(c.startMs) +
                                  ' → ' +
                                  formatCueTime(c.endMs) +
                                  '  ' +
                                  c.text,
                              )
                              .join('\n')}
                          </div>
                        </details>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            if (
                              !window.confirm(
                                '保留你的校对稿？下一次点击保存字幕才会替换已核对的新版。',
                              )
                            )
                              return;
                            updateDraft(key, {
                              ...draft,
                              original: JSON.stringify(toDrafts(selected.asr ?? [])),
                              version: versionOf(selected),
                            });
                            setCueState([...cues]);
                            setSubtitleIssue('已保留当前校对稿，点击「保存字幕」后才会替换新版。');
                          }}
                        >
                          保留我的校对稿
                        </Button>
                      </div>
                    )}
                    {savedNotice && (
                      <div className="cc-notice" role="status">
                        {savedNotice}
                        <Button size="sm" onClick={() => setTab('chatcut')}>
                          回到 ChatCut
                        </Button>
                      </div>
                    )}
                    {dirty && (
                      <div className="cc-notice" role="status">
                        未保存的原始字幕仅存在当前窗口。
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (window.confirm('放弃此素材的原始字幕修改并重新载入？')) {
                              updateDraft(key);
                              setSubtitleIssue('');
                              setCueState(toDrafts(selected.asr ?? []));
                              void refreshAssets();
                            }
                          }}
                        >
                          放弃修改
                        </Button>
                      </div>
                    )}
                    <div className="row-between">
                      <div className="row">
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="subtitle-add"
                          onClick={addCue}
                        >
                          添加片段
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid="subtitle-save"
                          disabled={conflict}
                          onClick={() => void saveSubtitles()}
                        >
                          保存字幕
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="subtitle-export"
                          disabled={dirty || !cues.length}
                          onClick={() => void exportSrt()}
                        >
                          导出 .srt
                        </Button>
                      </div>
                      <span className="text-xs muted">共 {cues.length} 段</span>
                    </div>
                    {cues.length === 0 ? (
                      <EmptyState
                        icon="pen"
                        title="还没有字幕"
                        description="可以点击「语音转写」自动生成，或手动添加片段。时间码格式 mm:ss.mmm。"
                      />
                    ) : (
                      <table className="cue-table">
                        <thead>
                          <tr>
                            <th style={{ width: 92 }}>开始</th>
                            <th style={{ width: 92 }}>结束</th>
                            <th>文本</th>
                            <th style={{ width: 150 }}>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cues.map((cue, index) => (
                            <tr key={index}>
                              <td>
                                <input
                                  className="cue-input"
                                  aria-label={'第 ' + (index + 1) + ' 行开始时间'}
                                  value={cue.startText}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, startText: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <input
                                  className="cue-input"
                                  aria-label={'第 ' + (index + 1) + ' 行结束时间'}
                                  value={cue.endText}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, endText: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <textarea
                                  className="cue-text"
                                  rows={2}
                                  aria-label={'第 ' + (index + 1) + ' 行原始字幕'}
                                  value={cue.text}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, text: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <div className="row">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={index === cues.length - 1}
                                    onClick={() => mergeCue(index)}
                                  >
                                    合并
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => splitCue(index)}>
                                    拆分
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      if (
                                        !window.confirm(
                                          '删除第 ' +
                                            (index + 1) +
                                            ' 行原始字幕？保存前可放弃全部修改。',
                                        )
                                      )
                                        return;
                                      setCues(cues.filter((_, itemIndex) => itemIndex !== index));
                                    }}
                                  >
                                    删除
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <div className="text-xs muted">
                      原始字幕按素材保存，和 ChatCut 剪后字幕分开。导出到项目 media
                      目录，遇到同名文件自动编号，不覆盖原件。
                    </div>
                  </fieldset>
  );
}
