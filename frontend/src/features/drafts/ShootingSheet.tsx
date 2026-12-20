import { useEffect, useState } from 'react';
import { TeleprompterModal } from '../../components/TeleprompterModal';
import { Button } from '../../components/ui/Button';
import { unwrap, errorMessage } from '../../lib/api';
import type { ShootingSheet as Sheet } from '../../shared/director';

export function ShootingSheet({
  projectId,
  script,
  busy,
}: {
  projectId: string;
  script: string;
  busy: boolean;
}) {
  const [data, setData] = useState<Sheet>();
  const [playing, setPlaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [reload, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setData(undefined);
    setError('');
    unwrap(window.mediadesk.director.shootingSheet(projectId, ctrl.signal))
      .then((next) => {
        if (!ctrl.signal.aborted) setData(next);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [projectId, script, reload]);
  const run = async (preview: boolean) => {
    if (!data || busy || checking) return;
    setChecking(true);
    setError('');
    try {
      const current = await unwrap(window.mediadesk.director.shootingSheet(projectId));
      if (current.revision !== data.revision) {
        setData(current);
        setError('主稿或笔记已变化，请核对后重试。');
        return;
      }
      if (preview) {
        setPlaying(true);
        return;
      }
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([current.plan], { type: 'text/plain;charset=utf-8' }));
      link.href = url;
      link.download = '分段拍摄单.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  if (!data)
    return (
      <p role="status">
        {error || '正在整理项目笔记…'}{' '}
        {error && (
          <Button size="sm" onClick={() => retry((n) => n + 1)}>
            重试
          </Button>
        )}
      </p>
    );
  if (script !== data.script) return <p role="alert">保存的版本与编辑器不同，请回到主稿核对。</p>;
  return (
    <section aria-label="分段拍摄单" className="shooting-sheet">
      <header>
        <strong>分段拍摄单</strong>
        <Button
          disabled={busy || checking || !script.trim()}
          onClick={() => void run(true)}
          size="sm"
          variant="primary"
        >
          用主稿排练
        </Button>
        <Button disabled={busy || checking || !script.trim()} onClick={() => void run(false)} size="sm">
          导出拍摄单
        </Button>
      </header>
      {error && <p role="alert">{error}</p>}
      {data.unresolved > 0 && <p role="status">有 {data.unresolved} 条笔记无法唯一定位，已在末尾列出原段。</p>}
      {script.trim() ? (
        <pre className="prep-pre">{data.plan}</pre>
      ) : (
        <p>先写下主稿，关联的画面会跟随段落一起显示。</p>
      )}
      {playing && <TeleprompterModal studio text={data.script} onClose={() => setPlaying(false)} />}
    </section>
  );
}
