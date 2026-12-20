import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { ToastApi } from '../../components/ui/Toast';
import { applyTitleFormula, formulasForPlatform } from '../../lib/titleFormulas';
import type { MediaAssetDto, ProjectDto, WechatExportDto, WechatInfoDto, WechatRenderDto, WechatThemeDto } from '../../shared/types';

interface WechatPublishingPanelModel {
  themes: WechatThemeDto[];
  themeId: string;
  busy: string | null;
  setThemeId: React.Dispatch<React.SetStateAction<string>>;
  wechatTitle: string;
  setWechatTitle: React.Dispatch<React.SetStateAction<string>>;
  wechatDigest: string;
  setWechatDigest: React.Dispatch<React.SetStateAction<string>>;
  suggestTitles: () => Promise<void>;
  setShowFormulas: React.Dispatch<React.SetStateAction<boolean>>;
  formulaTopic: string;
  setFormulaTopic: React.Dispatch<React.SetStateAction<string>>;
  activeProject: ProjectDto;
  rendering: boolean;
  renderWechat: (theme: string, title?: string | undefined, digest?: string | undefined) => Promise<void>;
  showFormulas: boolean;
  tab: "wechat";
  platformId: string;
  setTitleVariants: React.Dispatch<React.SetStateAction<string[]>>;
  toast: ToastApi;
  titleVariants: string[];
  coverAssetId: string;
  setCoverAssetId: React.Dispatch<React.SetStateAction<string>>;
  imageAssets: MediaAssetDto[];
  generateWechatCover: () => Promise<void>;
  wechatReady: boolean;
  copyRichText: () => Promise<void>;
  exportHtml: () => Promise<void>;
  canPush: boolean | undefined;
  pushDraft: () => Promise<void>;
  wechatExport: WechatExportDto | null;
  appIdInput: string;
  wechatInfo: WechatInfoDto | null;
  setAppIdInput: React.Dispatch<React.SetStateAction<string>>;
  appSecretInput: string;
  setAppSecretInput: React.Dispatch<React.SetStateAction<string>>;
  saveWechatConfig: () => Promise<void>;
  renderError: string;
  previewStale: boolean;
  rendered: (WechatRenderDto & { source: string; }) | null;
  configError: string;
}

export function WechatPublishingPanel({ model }: { model: WechatPublishingPanelModel }) {
  const { themes, themeId, busy, setThemeId, wechatTitle, setWechatTitle, wechatDigest, setWechatDigest, suggestTitles, setShowFormulas, formulaTopic, setFormulaTopic, activeProject, rendering, renderWechat, showFormulas, tab, platformId, setTitleVariants, toast, titleVariants, coverAssetId, setCoverAssetId, imageAssets, generateWechatCover, wechatReady, copyRichText, exportHtml, canPush, pushDraft, wechatExport, appIdInput, wechatInfo, setAppIdInput, appSecretInput, setAppSecretInput, saveWechatConfig, renderError, previewStale, rendered, configError } = model;
  return (
    <div className="publish-layout" data-testid="publish-wechat">
            <div className="publish-config">
              <div className="field">
                <label className="field-label">排版主题</label>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {themes.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      className={`chip${theme.id === themeId ? ' is-on' : ''}`}
                      disabled={busy !== null} aria-pressed={theme.id === themeId} onClick={() => setThemeId(theme.id)}
                    >
                      {theme.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label className="field-label">文章标题</label>
                <input
                  className="input"
                  aria-label="文章标题" value={wechatTitle} disabled={busy !== null}
                  onChange={(event) => setWechatTitle(event.target.value)}
                  placeholder="公众号标题"
                />
              </div>
              <div className="field">
                <label className="field-label">摘要</label>
                <textarea
                  className="textarea"
                  rows={3}
                  aria-label="摘要" value={wechatDigest} disabled={busy !== null}
                  onChange={(event) => setWechatDigest(event.target.value)}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void suggestTitles()}
                >
                  {busy === 'titles' ? '生成中…' : 'AI 生成 6 组标题'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="title-formulas-open"
                  onClick={() => {
                    setShowFormulas((v) => !v);
                    if (formulaTopic.length === 0) {
                      setFormulaTopic(wechatTitle || activeProject?.title || '');
                    }
                  }}
                >
                  标题公式库
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={rendering || busy !== null}
                  onClick={() => void renderWechat(themeId, wechatTitle, wechatDigest)}
                >
                  {rendering ? '预览中…' : '刷新预览'}
                </Button>
              </div>
              {showFormulas ? (
                <div className="field" data-testid="title-formulas-panel">
                  <label className="field-label">标题公式（按当前平台：{tab === 'wechat' ? '公众号' : platformId}）</label>
                  <input
                    className="input"
                    data-testid="title-formula-topic"
                    aria-label="公式主题" value={formulaTopic}
                    placeholder="话题/关键词，如 手机卡顿清理"
                    onChange={(event) => setFormulaTopic(event.target.value)}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
                    {formulasForPlatform(tab === 'wechat' ? 'wechat' : platformId).map((formula) => {
                      const applied = applyTitleFormula(formula, formulaTopic);
                      return (
                        <div key={formula.id} className="row" style={{ justifyContent: 'space-between' }}>
                          <span className="text-sm text-xs">
                            <span className="badge">{formula.name}</span> {applied}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`title-formula-apply-${formula.id}`}
                            onClick={() => {
                              setTitleVariants((current) =>
                                current.includes(applied) ? current : [applied, ...current].slice(0, 12),
                              );
                              toast.notify('已加入标题候选，点候选设为标题后走终检。', 'success');
                            }}
                          >
                            套用
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {titleVariants.length === 0 ? null : (
                <div className="title-variants">
                  {titleVariants.map((title) => (
                    <button
                      key={title}
                      type="button"
                      className="title-variant" disabled={busy !== null}
                      onClick={() => {
                        setWechatTitle(title);
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </div>
              )}
              <div className="field">
                <label className="field-label">封面图</label>
                <div className="row">
                  <select
                    className="select"
                    aria-label="文章封面" value={coverAssetId} disabled={busy !== null}
                    onChange={(event) => setCoverAssetId(event.target.value)}
                  >
                    <option value="">无封面</option>
                    {imageAssets.map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.filename}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void generateWechatCover()}
                  >
                    {busy === 'cover' ? '生成中…' : '生成 2.35:1'}
                  </Button>
                </div>
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button variant="primary" size="sm" disabled={busy !== null || !wechatReady} onClick={() => void copyRichText()}>
                  复制富文本
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-export-html"
                  disabled={busy !== null || !wechatReady}
                  onClick={() => void exportHtml()}
                >
                  {busy === 'export-html' ? '导出中…' : '导出 HTML / ZIP'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-push"
                  disabled={busy !== null || !canPush}
                  onClick={() => void pushDraft()}
                >
                  {busy === 'push' ? '推送中…' : '推送公众号草稿'}
                </Button>
              </div>
              {wechatReady && !canPush && <div className="field-hint">推送草稿需要先选择封面并配置公众号，复制和本地导出无需凭据。</div>}
              {wechatExport === null ? null : (
                <div className="export-result">
                  <div className="text-xs">HTML：{wechatExport.htmlRelPath}</div>
                  <div className="text-xs">ZIP：{wechatExport.zipRelPath}</div>
                  <div className="text-xs">标题与摘要已保存到导出包内的 article.json。</div>
                </div>
              )}
              <div className="publish-divider" />
              <div className="text-xs secondary">公众号官方凭据（保存在本机文件，请勿分享）</div>
              <div className="row">
                <input
                  className="input"
                  data-testid="wechat-appid"
                  aria-label="公众号 AppID" value={appIdInput}
                  placeholder={
                    wechatInfo?.appIdConfigured === true
                      ? `已配置：${wechatInfo.appIdMasked}`
                      : 'AppID'
                  }
                  onChange={(event) => setAppIdInput(event.target.value)}
                />
                <input
                  className="input"
                  data-testid="wechat-secret"
                  type="password"
                  aria-label="公众号 AppSecret" value={appSecretInput}
                  placeholder={
                    wechatInfo?.secretConfigured === true ? '已配置，输入可替换' : 'AppSecret'
                  }
                  onChange={(event) => setAppSecretInput(event.target.value)}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                data-testid="wechat-save-config"
                disabled={busy !== null}
                onClick={() => void saveWechatConfig()}
              >
                保存公众号凭据
              </Button>
            </div>
            <div className="wechat-preview-wrap">
              {renderError ? <div className="workflow-note is-warning" role="alert">{renderError}
                <Button onClick={() => void renderWechat(themeId, wechatTitle, wechatDigest)}>重试预览</Button>
              </div> : null}
              {previewStale && <div className="workflow-note">标题、摘要或主题已修改，请刷新预览后核对。</div>}
              {rendered === null ? (renderError || configError ? null :
                <EmptyState icon="file" title="正在生成预览…" />
              ) : (
                <iframe
                  className="wechat-frame"
                  title="公众号排版预览"
                  sandbox=""
                  srcDoc={rendered.html}
                  data-testid="wechat-preview"
                />
              )}
            </div>
          </div>
  );
}
