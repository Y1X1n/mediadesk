import { useRef, useState } from 'react';
import type { FeedPreview } from '../../shared/contracts/editorial';
import { unwrap, errorMessage } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { api, Btn, date, kinds, platforms, useDesk } from './shared';

export function FeedImport({ initial, trackId, onDone }: {
  initial: string; trackId: string; onDone: (kind: string) => void;
}) {
  const { act, t, setPop, go } = useDesk();
  const toast = useToast();
  const [kind, change] = useState(initial);
  const [pending, wait] = useState(false);
  const [error, report] = useState('');
  const [preview, show] = useState<FeedPreview>();
  const [checked, pick] = useState<string[]>([]);
  const content = useRef('');
  if (!t || trackId !== t.profile.id) return <Btn onClick={() => { setPop(null); go('profile'); }}>先选择导入的赛道</Btn>;
  const read = async (file?: File) => {
    show(undefined);
    report('');
    pick([]);
    if (!file) return;
    if (file.size > 800000) return report('请选择 800 KB 以内的文件');
    wait(true);
    try {
      content.current = await file.text();
      show(await unwrap(api.editorial.previewFeed({ trackId, content: content.current, kind })));
    } catch (e) { report(errorMessage(e)); }
    finally { wait(false); }
  };
  const save = async () => {
    const result = await act('importFeed', { trackId, confirmed: true, kind, works: checked, content: content.current });
    if (result) {
      toast.notify('已导入 ' + result.imported + ' 条材料', 'success');
      setPop(null);
      onDone(preview!.items[0].kind);
    }
  };
  return <div className="feed-import">
    <strong>{t.profile.name} · 近 {t.profile.hours} 小时</strong>
    <p>支持 JSONL、JSON 数组和 hot-boards.json 热榜。最多 500 条，单次导入 100 条。</p>
    <label>清单用途　<select value={kind} disabled={pending} onChange={e => {
      change(e.target.value); show(undefined); pick([]); report('');
    }}>
      <option value="works">账号新作</option><option value="news">行业热点</option>
    </select></label>
    <small>需含 title 和 url，账号新作还需带时区的 publishedAt。热榜文件自动归入行业热点，缺少发布日期时标记导入时间。</small>
    <input key={kind} aria-label="选择上游文件" type="file" accept=".json,.jsonl" disabled={pending}
      onChange={e => void read(e.currentTarget.files?.[0])} />
    {pending && <p role="status">核对中…</p>}
    {error && <p role="alert" className="feed-error">{error}</p>}
    {preview && <>
      <p role="status">可选 {preview.items.length} 条　·　重复 {preview.duplicates}　·　时间不符 {preview.expired}　·　关键词不符 {preview.unmatched}　·　平台或格式不符 {preview.excluded}</p>
      {!!preview.items.length && <>
        <div className="feed-options">
          {preview.items.map(m => <label key={m.id}>
            <input type="checkbox" checked={checked.includes(m.id)} disabled={checked.length >= 100 && !checked.includes(m.id)}
              onChange={e => pick(e.target.checked ? [...checked,m.id] : checked.filter(id => id !== m.id))} />
            <span>{m.title}<small>{[kinds[m.kind],platforms[m.platform],m.author,date(m.date),m.metric].filter(Boolean).join(' · ')}</small>
              {m.summary && <small>{m.summary}</small>}<small>{m.url}</small>
            </span>
          </label>)}
        </div>
        <div className="feed-end">
          <Btn onClick={() => pick(checked.length ? [] : preview.items.slice(0,100).map(m => m.id))}>
            {checked.length ? '清空选择' : preview.items.length > 100 ? '选择前 100 条' : '全部选择'}
          </Btn>
          <Btn variant="primary" disabled={!checked.length} onClick={() => void save()}>导入已选 {checked.length} 条</Btn>
        </div>
      </>}
    </>}
  </div>;
}
