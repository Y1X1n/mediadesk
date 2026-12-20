import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type { MediaAssetDto } from '../../shared/types';

interface MediaCoverEditorModel {
  coverPrompt: string;
  setCoverPrompt: React.Dispatch<React.SetStateAction<string>>;
  coverRatio: string;
  setCoverRatio: React.Dispatch<React.SetStateAction<string>>;
  busy: string | null;
  suggestCoverPrompt: () => Promise<void>;
  generateCover: () => Promise<void>;
  coverAsset: MediaAssetDto;
  imageUrls: Record<string, string>;
  imageAssets: MediaAssetDto[];
  setCover: (asset: MediaAssetDto) => Promise<void>;
}

export function MediaCoverEditor({ model }: { model: MediaCoverEditorModel }) {
  const { coverPrompt, setCoverPrompt, coverRatio, setCoverRatio, busy, suggestCoverPrompt, generateCover, coverAsset, imageUrls, imageAssets, setCover } = model;
  return (
    <div className="cover-panel" data-testid="cover-panel">
                    <div className="cover-form">
                      <div className="field">
                        <label className="field-label">画面提示词</label>
                        <textarea
                          className="textarea"
                          rows={3}
                          aria-label="画面提示词"
                          value={coverPrompt}
                          placeholder="如：冬日傍晚的火锅店门口，暖色灯光，老板在第一人称视角讲述"
                          onChange={(event) => setCoverPrompt(event.target.value)}
                        />
                      </div>
                      <div className="row">
                        <select
                          className="select"
                          style={{ width: 140 }}
                          aria-label="封面比例"
                          value={coverRatio}
                          onChange={(event) => setCoverRatio(event.target.value)}
                        >
                          <option value="3:4">竖屏 3:4</option>
                          <option value="16:9">横屏 16:9</option>
                          <option value="2.35:1">公众号 2.35:1</option>
                        </select>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy === 'suggest'}
                          onClick={() => void suggestCoverPrompt()}
                        >
                          {busy === 'suggest' ? '建议中…' : 'AI 建议提示词'}
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid="cover-generate"
                          disabled={busy === 'cover'}
                          onClick={() => void generateCover()}
                        >
                          {busy === 'cover' ? '生成中…' : '生成封面'}
                        </Button>
                      </div>
                      <div className="field-hint">
                        使用设置页配置的封面与配图模型；自定义 OpenAI 兼容/Flux 端点会走
                        /v1/images/generations。
                      </div>
                    </div>
                    <div className="cover-gallery">
                      {coverAsset !== null && imageUrls[coverAsset.id] !== undefined ? (
                        <div className="cover-current">
                          <img src={imageUrls[coverAsset.id]} alt="项目封面" />
                          <div className="text-xs muted">当前封面：{coverAsset.filename}</div>
                        </div>
                      ) : (
                        <div className="text-xs muted">还没有封面图。</div>
                      )}
                      {imageAssets.length > 1 ? (
                        <div className="cover-thumbs">
                          {imageAssets.map((asset) => (
                            <button
                              key={asset.id}
                              type="button"
                              className={`cover-thumb${asset.meta['isCover'] === true ? ' is-cover' : ''}`}
                              title={asset.filename}
                              onClick={() => void setCover(asset)}
                            >
                              {imageUrls[asset.id] === undefined ? (
                                <Icon name="file" size={16} />
                              ) : (
                                <img src={imageUrls[asset.id]} alt={asset.filename} />
                              )}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
  );
}
