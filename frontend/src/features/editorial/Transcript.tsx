import { useMemo, useState } from 'react';
import { useToast } from '../../components/ui/Toast';
import { Btn, useDesk, type Pop } from './shared';
import { readingsFor, type Reading } from './readings';
import './transcript.css';

export function useReadings() {
  const { t } = useDesk();
  return useMemo(() => readingsFor(t), [t]);
}

export function readingDialog(entry: Reading): Pop {
  return {
    title: '第 ' + entry.number + ' 条 · ' + entry.title,
    node: <Transcript entry={entry} />,
  };
}

function Transcript({ entry }: { entry: Reading }) {
  const [mode, choose] = useState('原稿对读');
  const { go } = useDesk();
  const toast = useToast();
  const study = mode === '原稿对读';
  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.source.text);
      toast.notify('已复制原稿', 'success');
    } catch {
      choose('纯原稿');
      toast.notify('未能访问剪贴板，请选中原稿复制', 'error');
    }
  }
  return (
    <article className="transcript">
      <div className="book-filters">
        {['原稿对读', '分段读', '纯原稿'].map((label) => (
          <button type="button" key={label} aria-pressed={mode === label} onClick={() => choose(label)}>
            {label}
          </button>
        ))}
        <span className="stretch" />
        <Btn onClick={copy}>复制原稿</Btn>
      </div>
      {study && (
        <div className="reading-intro">
          <p>{entry.summary}</p>
          {entry.related.map((m) => (
            <details key={m.id}>
              <summary>编导方法 · {m.title}{m.enabled ? '' : '（未启用）'}</summary>
              <p className="prose">{m.text}</p>
              {m.fit && <p>适用　{m.fit}</p>}
              {m.avoid && <p>不适用　{m.avoid}</p>}
              <Btn variant="flat" onClick={() => go('methods', m.id)}>查看跨篇原句</Btn>
            </details>
          ))}
        </div>
      )}
      {mode === '纯原稿' ? (
        <p className="verbatim">{entry.source.text}</p>
      ) : (
        entry.parts.map((part, i) => (
          <section key={i}>
            <h3><span>{String(i + 1).padStart(2, '0')}</span>{part.title}</h3>
            <div className={study ? 'parallel' : ''}>
              <p className="verbatim">{part.original}</p>
              {study && <div className="analysis-note"><b>编导拆解</b>{part.note}</div>}
            </div>
          </section>
        ))
      )}
      {study && <footer className="analysis-note"><b>回看全篇</b>{entry.closing}</footer>}
    </article>
  );
}

export function ReadingShelf({ entries, query }: { entries: Map<string, Reading>; query: string }) {
  const { t, setPop } = useDesk();
  const [method, filter] = useState('');
  const numbers = /^(?:第\s*)?(\d+)\s*条?$/.exec(query);
  const matches = [...entries.values()].filter((e) => {
    if (method && !e.related.some((m) => m.id === method)) return false;
    if (!query) return true;
    if (numbers) return e.number === Number(numbers[1]);
    return [e.source.title, e.title, e.summary, e.closing, e.source.text,
      ...e.parts.flatMap((p) => [p.title, p.note]), ...e.related.map((m) => m.title),
    ].some((v) => v.toLowerCase().includes(query));
  }).sort((a, b) => a.number - b.number);
  return (
    <div className="reading-shelf">
      <div className="row wrap">
        <strong>{matches.length} 条原稿 · {matches.reduce((n, e) => n + e.parts.length, 0)} 段</strong>
        <div className="stretch" />
        <select aria-label="按编导方法筛选" value={method} onChange={(e) => filter(e.target.value)}>
          <option value="">全部编导方法</option>
          {t?.methods.filter((m) => [...entries.values()].some((e) => e.related.includes(m))).map((m) => (
            <option key={m.id} value={m.id}>{m.title}</option>
          ))}
        </select>
      </div>
      {matches.map((entry) => (
        <button className="reading-link" type="button" key={entry.source.id} onClick={() => setPop(readingDialog(entry))}>
          <span className="leaf-number">{entry.number}</span>
          <span><b>{entry.title}</b><small>{entry.summary}</small></span>
          <span>{entry.parts.length} 段 ›</span>
        </button>
      ))}
      {!matches.length && <p className="hint">没有匹配的原稿，可换个关键词或清除筛选。</p>}
    </div>
  );
}
