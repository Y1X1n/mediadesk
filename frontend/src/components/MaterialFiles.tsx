import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import type { ImportStatsDto, MaterialFilterDto, ReferenceDto } from '../shared/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

type Format = 'csv' | 'json';
type Receipt = { name: string; format: Format; stats: ImportStatsDto; retry: boolean };
const fileLimit = (10 << 20) - 256;
const splitNotice = '内容超过单次导入上限，请拆成较小的 UTF-8 文件。';

export function useMaterialFiles(
  scope: 'radar' | 'discover',
  disabled: boolean,
  refresh: () => Promise<void>,
  input: RefObject<HTMLInputElement | null>,
) {
  const feedback = useRef<HTMLDivElement>(null);
  const refreshing = useRef<typeof refresh | null>(refresh);
  const locked = useRef(false);
  const [working, setWorking] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [issue, setIssue] = useState('');

  // A file can finish after the user has typed a different filter.
  useLayoutEffect(() => {
    refreshing.current = refresh;
    return () => {
      refreshing.current = null;
    };
  }, [refresh]);
  useLayoutEffect(() => {
    if (!editing && !working && (receipt || issue))
      feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [receipt, issue, working, editing]);
  const blocked = disabled || working;
  const choose = (format?: Format) => {
    if (!input.current || blocked || locked.current) return;
    input.current.accept = format ? '.' + format : '.csv,.json';
    input.current.click();
  };

  const submit = async (file?: File) => {
    if (locked.current || blocked || (!file && !receipt)) return;
    locked.current = true;
    setWorking(true);
    setIssue('');
    let sent = false;
    try {
      const name = file?.name ?? receipt!.name;
      const format = name.split('.').at(-1)?.toLowerCase();
      if (
        (format !== 'csv' && format !== 'json') ||
        (file && !input.current?.accept.split(',').includes('.' + format))
      ) {
        throw new Error('请选择匹配的 CSV 或 JSON 文件。');
      }
      let text = draft;
      if (file) {
        if (file.size > fileLimit) throw new Error(splitNotice);
        const data = await file.arrayBuffer();
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(data);
        } catch {
          throw new Error('无法读取文字，请将文件另存为 UTF-8 编码后再导入。');
        }
      }
      if (!text.trim()) throw new Error('内容为空，请检查后重试。');
      if (new Blob([JSON.stringify(text)]).size > fileLimit) throw new Error(splitNotice);
      sent = true;
      const api = window.mediadesk.radar;
      const stats = await unwrap(format === 'json' ? api.importJson(text) : api.importCsv(text));
      setReceipt({ name, format, stats, retry: !file });
      setDraft(stats.retryText ?? '');
      setEditing(false);
      if (stats.inserted || stats.updated) void refreshing.current?.();
    } catch (error) {
      const prefix =
        sent && !(error instanceof ApiError) ? '导入结果未确认，请先检查素材库：' : '导入失败：';
      setIssue(prefix + errorMessage(error));
    } finally {
      setWorking(false);
      locked.current = false;
    }
  };

  const controls = (
    <>
      {scope === 'radar' ? (
        <>
          <Button
            size="sm"
            data-testid="radar-import-csv"
            disabled={blocked}
            onClick={() => choose('csv')}
          >
            导入 CSV
          </Button>
          <Button
            size="sm"
            data-testid="radar-import-json"
            disabled={blocked}
            onClick={() => choose('json')}
          >
            导入 JSON
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          data-testid="discover-import-file-button"
          disabled={blocked}
          onClick={() => choose()}
        >
          导入 CSV/JSON
        </Button>
      )}
      <input
        type="file"
        hidden
        ref={input}
        data-testid={scope + '-import-file'}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void submit(file);
        }}
      />
    </>
  );

  const stats = receipt?.stats;
  const failed = stats?.failed ?? [];
  const duplicates = stats?.duplicates ?? [];
  const row = (n: number) => '第 ' + n + (receipt?.format === 'json' ? ' 项' : ' 行');
  const summary = stats && receipt && (
    <>
      <span style={{ minWidth: 0 }}>
        {issue ? '上一次导入：' : receipt.retry ? '本次重试：' : ''}
        {receipt.name} · 新增 {stats.inserted} 条 · 更新 {stats.updated} 条 · 重复跳过{' '}
        {stats.skipped} 条 · 失败 {failed.length} 条
        {failed.slice(0, 2).map((e) => ' · ' + row(e.row) + '：' + e.message)}
        {duplicates.length > 0 && ' · ' + row(duplicates[0].row) + '：' + duplicates[0].message}
      </span>
      {failed.length > 0 && stats.retryText && (
        <Button
          size="sm"
          disabled={blocked}
          data-testid="material-fix-failed"
          onClick={() => {
            setIssue('');
            setEditing(true);
          }}
        >
          校对失败项
        </Button>
      )}
      {scope === 'discover' && (stats.inserted > 0 || stats.updated > 0) && (
        <small>未标平台的素材可在「选题与拆解」查看。</small>
      )}
    </>
  );

  const notice = (
    <>
      {!editing && issue && (
        <div ref={feedback} className="workflow-note is-warning" role="alert">
          {issue}
          <Button variant="ghost" size="sm" onClick={() => setIssue('')}>
            关闭提示
          </Button>
        </div>
      )}
      {!editing && (working || receipt) && (
        <div
          className={failed.length ? 'workflow-note is-warning' : 'workflow-note'}
          role="status"
          data-testid="material-import-summary"
          ref={issue ? undefined : feedback}
        >
          {working ? (
            '正在导入文件…'
          ) : (
            <>
              {summary}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setReceipt(null);
                  setDraft('');
                }}
              >
                收起
              </Button>
            </>
          )}
        </div>
      )}
      {editing && receipt && (
        <Modal
          title="校对失败项"
          testId="material-import-repair"
          onClose={() => {
            if (!working) {
              setEditing(false);
              setIssue('');
            }
          }}
          footer={
            <>
              <Button
                disabled={working}
                onClick={() => {
                  setEditing(false);
                  setIssue('');
                }}
              >
                返回
              </Button>
              <Button
                variant="primary"
                disabled={blocked || !draft.trim()}
                data-testid="material-retry-failed"
                onClick={() => void submit()}
              >
                {working ? '正在重试…' : '只重试失败项（' + failed.length + '）'}
              </Button>
            </>
          }
        >
          <p>
            下方只列出未导入的记录，按原顺序排列。请保留
            {receipt.format === 'csv' ? ' CSV 表头' : ' JSON 数组格式'}，改好后重试。
          </p>
          <ol style={{ maxHeight: 112, overflowY: 'auto' }}>
            {failed.map((e) => (
              <li key={e.row}>
                {row(e.row)}：{e.message}
              </li>
            ))}
          </ol>
          <textarea
            className="input"
            aria-label="待重试内容"
            rows={7}
            value={draft}
            disabled={working}
            onChange={(e) => {
              setIssue('');
              setDraft(e.currentTarget.value);
            }}
            style={{ width: '100%', height: '22vh', fontFamily: 'monospace', resize: 'vertical' }}
          />
          {issue && (
            <div role="alert" className="workflow-note is-warning">
              {issue}
            </div>
          )}
        </Modal>
      )}
    </>
  );
  return { controls, notice, working };
}

export function useMaterialExport(
  filter: MaterialFilterDto,
  items: ReferenceDto[],
  disabled: boolean,
) {
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [working, setWorking] = useState(false);
  const locked = useRef(false);
  // Preserve selections across “load more”, but never across a new query
  // or removal of a previously visible row.
  useLayoutEffect(() => setSelected(new Set()), [filter]);
  useLayoutEffect(() => {
    setSelected((previous) => {
      if (!previous.size) return previous;
      const retained = new Set(items.filter((x) => previous.has(x.id)).map((x) => x.id));
      return retained.size === previous.size ? previous : retained;
    });
  }, [items]);
  const blocked = disabled || working || !items.length;
  const download = async (onlySelected: boolean) => {
    if (blocked || locked.current || (onlySelected && !selected.size)) return;
    locked.current = true;
    setWorking(true);
    try {
      const query = onlySelected ? { ...filter, referenceIds: [...selected] } : filter;
      const result = await unwrap(window.mediadesk.discover.exportCsv(query));
      if (!result.count) throw new Error('没有匹配的记录，请重新核对筛选条件。');
      const href = URL.createObjectURL(
        new Blob(['\uFEFF', result.csv], { type: 'text/csv;charset=utf-8' }),
      );
      try {
        const anchor = document.createElement('a');
        anchor.href = href;
        anchor.download =
          '选题素材-' +
          filter.column +
          '-' +
          filter.status +
          (onlySelected ? '-已选' : '') +
          '.csv';
        anchor.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
      toast.notify(
        '已请求下载 ' +
          result.count +
          ' 条。' +
          (result.protected ? '疑似公式的文本前已加单引号，本地原文未变。' : ''),
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      locked.current = false;
      setWorking(false);
    }
  };
  const controls = (
    <Button
      size="sm"
      data-testid="material-export-all"
      title="下载当前筛选的全部结果，不限已加载页数"
      disabled={blocked}
      onClick={() => void download(false)}
    >
      {selected.size ? '导出筛选全部' : '导出 CSV'}
    </Button>
  );
  const selection = items.length > 0 && (
    <div className="workflow-note" style={{ padding: '5px 10px' }}>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={selected.size === items.length}
          ref={(node) => {
            if (node) node.indeterminate = selected.size > 0 && selected.size < items.length;
          }}
          disabled={blocked}
          onChange={(e) =>
            setSelected(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())
          }
        />
        选中已加载的 {items.length} 条
      </label>
      {selected.size ? (
        <>
          <Button
            size="sm"
            variant="primary"
            disabled={blocked}
            data-testid="material-export-selected"
            onClick={() => void download(true)}
          >
            导出已选（{selected.size}）
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={blocked}
            onClick={() => setSelected(new Set())}
          >
            取消选择
          </Button>
        </>
      ) : (
        <small>「导出 CSV」下载全部筛选结果</small>
      )}
    </div>
  );
  const checkbox = (item: ReferenceDto) => (
    <input
      type="checkbox"
      aria-label={'选择导出：' + item.title}
      data-testid={'material-export-' + item.id}
      disabled={blocked}
      checked={selected.has(item.id)}
      style={{ flexShrink: 0, width: 16, height: 16, margin: 0 }}
      onChange={(e) => {
        const checked = e.target.checked;
        setSelected((previous) => {
          const next = new Set(previous);
          if (checked) next.add(item.id);
          else next.delete(item.id);
          return next;
        });
      }}
    />
  );
  return { controls, selection, checkbox };
}
