import { Icon } from '../../components/Icons';
import { ManuscriptInput } from './ManuscriptInput';
import { PreviousDrafts } from '../../components/PreviousDrafts';
import { ManuscriptOutline, useProjectBoard } from './ManuscriptOutline';
import { useRef, useState } from 'react';
import { Notebook } from '../../components/director/Notebook';
import { useToast } from '../../components/ui/Toast';
import { DraftOrder, getParagraphs } from './DraftOrder';
import './storyDesk.css';
import { Button } from '../../components/ui/Button';
import type { ProjectDto, ScriptVersionDto } from '../../shared/types';
import { ORIGIN_LABELS, formatDateTime } from '../../shared/types';
import type { PageKey } from '../../state/AppContext';

interface ManuscriptWorkAreaModel {
  visitDirector: () => Promise<void>;
  startWriting: (kind: 'selection', range: { start: number; end: number; text: string }) => Promise<void>;
  versions: ScriptVersionDto[];
  refreshVersions: (projectId: string) => Promise<void>;
  activeProject: ProjectDto;
  findVersion: string;
  setFindVersion: React.Dispatch<React.SetStateAction<string>>;
  filteredVersions: ScriptVersionDto[];
  ready: boolean;
  openVersion: (version: ScriptVersionDto) => Promise<void>;
  saveStatus: string;
  setPage: (page: PageKey) => void;
  saving: boolean;
  conflict: string | null;
  externalNotice: boolean;
  saveContent: (
    next: string,
    expected: string | null,
    force?: boolean,
    overwrite?: boolean,
  ) => Promise<boolean>;
  content: string;
  updatedAt: string | null;
  readFailed: boolean;
  loadProject: (projectId: string, checkDirty: boolean) => Promise<void>;
  backupReady: boolean;
  savedContent: string;
  manual: boolean;
  previousDrafts: string[];
  setPreviousDrafts: React.Dispatch<React.SetStateAction<string[]>>;
  setExternalNotice: React.Dispatch<React.SetStateAction<boolean>>;
  loading: boolean;
  setContent: React.Dispatch<React.SetStateAction<string>>;
  handOff: (target: 'media' | 'publish' | 'wechat') => Promise<void>;
  openFolder: () => Promise<void>;
}

export function ManuscriptWorkArea({ model }: { model: ManuscriptWorkAreaModel }) {
  const {
    versions,
    refreshVersions,
    activeProject,
    findVersion,
    setFindVersion,
    filteredVersions,
    ready,
    openVersion,
    saveStatus,
    setPage,
    saving,
    conflict,
    externalNotice,
    saveContent,
    content,
    updatedAt,
    readFailed,
    loadProject,
    backupReady,
    savedContent,
    manual,
    previousDrafts,
    setPreviousDrafts,
    setExternalNotice,
    loading,
    setContent,
    handOff,
    openFolder,
  } = model;
  const board = useProjectBoard(activeProject.id);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [range, pick] = useState({ start: 0, end: 0 });
  const [focus, focusMode] = useState(false);
  const [notes, showNotes] = useState(true);
  const [lastMove, setLastMove] = useState<{ before: string; after: string }>();
  const toast = useToast();
  const locked = !ready || saving || conflict !== null || externalNotice;
  const selected = content.slice(range.start, range.end);
  const paragraphs = getParagraphs(content);
  const jump = (start: number, end: number) => {
    pick({ start, end });
    window.requestAnimationFrame(() => {
      const field = editor.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(start, end);
      const mirror = document.createElement('div');
      const css = window.getComputedStyle(field);
      Object.assign(mirror.style, {
        position: 'absolute',
        visibility: 'hidden',
        width: field.clientWidth + 'px',
        boxSizing: 'border-box',
        overflowWrap: 'break-word',
        whiteSpace: 'pre-wrap',
        font: css.font,
        lineHeight: css.lineHeight,
        padding: css.padding,
        letterSpacing: css.letterSpacing,
      });
      mirror.textContent = field.value.slice(0, start) + '|';
      document.body.appendChild(mirror);
      field.scrollTop = Math.max(0, mirror.offsetHeight - field.clientHeight / 3);
      mirror.remove();
    });
  };
  const applyMove = (next: string, pos: number) => {
    if (locked) return;
    setLastMove({ before: content, after: next });
    setContent(next);
    jump(pos, pos);
  };
  const insert = (value: string) => {
    const end = editor.current?.selectionEnd ?? content.length;
    const next = content.slice(0, end) + value + content.slice(end);
    applyMove(next, end + value.length);
  };
  const locate = (anchor: string) => {
    const start = content.indexOf(anchor);
    if (start < 0 || start !== content.lastIndexOf(anchor))
      toast.notify('对应原文已改动或出现多次，请核对笔记。', 'info');
    else jump(start, start + anchor.length);
  };
  return (
    <div className={'studio story-desk' + (focus ? ' is-focus' : '')} style={{ flex: 1, minHeight: 0 }}>
      <div className="studio-side">
        <ManuscriptOutline {...board} />
        <DraftOrder
          items={paragraphs}
          cursor={range.start}
          content={content}
          jump={jump}
          apply={applyMove}
          disabled={locked}
        />
        <div className="studio-side-head">
          <span className="studio-side-title">历史版本 · {versions.length}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            title="刷新版本列表"
            onClick={() => {
              void refreshVersions(activeProject.id);
            }}
          >
            <Icon name="refresh" size={13} />
          </button>
        </div>
        {versions.length > 4 && (
          <input
            type="search"
            className="input version-query"
            aria-label="查找历史版本"
            placeholder="查找名称或日期"
            value={findVersion}
            onChange={(e) => setFindVersion(e.target.value)}
          />
        )}
        <div className="version-list" data-testid="version-list">
          {versions.length > 0 && !filteredVersions.length && (
            <Button size="sm" variant="ghost" onClick={() => setFindVersion('')}>
              无匹配 · 清空查找
            </Button>
          )}
          {versions.length === 0 ? (
            <div className="text-xs muted" style={{ padding: 8 }}>
              暂无历史版本
            </div>
          ) : (
            filteredVersions.map((version) => (
              <button
                key={version.relPath}
                type="button"
                className="version-item"
                title={'预览 ' + version.label}
                disabled={!ready}
                onClick={() => {
                  void openVersion(version);
                }}
              >
                <span className="version-item-label">{version.label}</span>
                <span className="version-item-meta">
                  {ORIGIN_LABELS[version.origin]} · {version.charCount} 字
                </span>
                <span className="version-item-meta">{formatDateTime(version.createdAt)}</span>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="studio-main">
        <div className="studio-editor-wrap">
          <div className="studio-author">
            <div className="studio-author-title">
              <h2>项目主稿</h2>
              <span className="text-xs muted" role="status">
                {saveStatus}
              </span>
            </div>
            <div className="studio-author-controls">
              <Button size="sm" variant="ghost" onClick={() => setPage('workspace')}>
                项目工作台
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!ready || saving || conflict !== null || externalNotice}
                title="保存为一个历史版本（Ctrl+S）"
                onClick={() => void saveContent(content, updatedAt, true)}
              >
                保存版本
              </Button>
            </div>
          </div>
          {readFailed && (
            <div className="conflict-banner" role="alert">
              <span>暂时无法读取这个项目，未写入任何改动。</span>
              <Button size="sm" onClick={() => void loadProject(activeProject.id, false)}>
                重新读取
              </Button>
            </div>
          )}
          {!backupReady && content !== savedContent && (
            <p className="text-sm muted">临时备份不可用，请先保存或复制，勿刷新或关闭。</p>
          )}
          {manual && content !== savedContent && (
            <p className="text-sm muted">这份草稿尚未写入文件。确认后点击「保存版本」，再继续自动保存。</p>
          )}
          <PreviousDrafts
            items={previousDrafts}
            discard={(i) => setPreviousDrafts((items) => items.filter((_, index) => index !== i))}
          />
          {externalNotice ? (
            <div className="conflict-banner" data-testid="external-banner">
              <span>检测到本地 script.md 已被外部修改。</span>
              <span className="row">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void loadProject(activeProject.id, false);
                  }}
                >
                  重新加载
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setExternalNotice(false);
                  }}
                >
                  保留当前编辑
                </Button>
              </span>
            </div>
          ) : null}
          {conflict !== null ? (
            <div className="conflict-banner" data-testid="conflict-banner">
              <span>主稿在外部已被修改，你的改动尚未保存。</span>
              <span className="row">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void loadProject(activeProject.id, false);
                  }}
                >
                  重新加载
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    void saveContent(content, conflict || null, true, true);
                  }}
                >
                  保留当前并覆盖
                </Button>
              </span>
            </div>
          ) : null}
          <div className="draft-strip">
            <button disabled={locked} onClick={() => void model.visitDirector()}>
              内容编导
            </button>
            <button aria-pressed={focus} onClick={() => focusMode(!focus)}>
              {focus ? '退出专注' : '专注写作'}
            </button>
            {!focus && (
              <button aria-pressed={notes} onClick={() => showNotes(!notes)}>
                采访与画面
              </button>
            )}
            {lastMove?.after === content && (
              <button
                disabled={locked}
                onClick={() => {
                  setContent(lastMove.before);
                  setLastMove(undefined);
                }}
              >
                撤销编排
              </button>
            )}
            {selected.trim() && (
              <button
                className="revise-selection"
                disabled={locked}
                onClick={() => void model.startWriting('selection', { ...range, text: selected })}
              >
                只改选中内容
              </button>
            )}
          </div>
          <ManuscriptInput
            ref={editor}
            onSelect={(e) => pick({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
            className="script-editor"
            disabled={!ready}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (!saving && !externalNotice && conflict === null) void saveContent(content, updatedAt, true);
              }
            }}
            value={content}
            placeholder={loading ? '正在载入稿件…' : '在这里直接写稿，或确认编导结构后点「按结构起稿」。'}
            onChange={(event) => {
              setContent(event.target.value);
            }}
          />
          <div className="studio-status">
            <span>
              {content.length} 字 · 约 {content ? Math.max(1, Math.floor(Array.from(content).length / 5)) : 0}{' '}
              秒
            </span>
            <span className="row">
              <span className="studio-path" title={'projects/' + activeProject.folderRelPath + '/script.md'}>
                projects/{activeProject.folderRelPath}/script.md
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready || saving}
                onClick={() => void handOff('media')}
              >
                送去剪辑
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready || saving}
                onClick={() => void handOff('publish')}
              >
                发布交接
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready || saving}
                onClick={() => void handOff('wechat')}
              >
                公众号文案
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void openFolder()}>
                <Icon name="folder" size={13} />
                打开项目文件夹
              </Button>
            </span>
          </div>
        </div>
      </div>
      {!focus && notes && board.outline && (
        <aside className="story-notes">
          <Notebook
            board={board.outline}
            onChange={board.setOutline}
            disabled={locked}
            selection={selected}
            insert={insert}
            locate={locate}
          />
        </aside>
      )}
    </div>
  );
}
