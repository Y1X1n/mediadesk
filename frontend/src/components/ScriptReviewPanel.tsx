import { useEffect, useState, type ReactNode } from 'react';
import type { ComplianceHitDto, ViralScoreDto } from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

type Snapshot = { content: string; updatedAt: string | null; revision?: string };
type Panel = '合规检查' | '文案评分' | '确认定稿';
const tabs: Panel[] = ['合规检查', '文案评分', '确认定稿'];
const dimensions = [['hookPower','开头'],['infoDensity','信息'],['emotionArc','情绪'],['oralFluency','口语'],['conversionCta','转化']] as const;

export function ScriptReviewPanel({ projectId, initial, onClose, onWritten }: {
  projectId: string;
  initial: Snapshot;
  onClose: () => void;
  onWritten: () => Promise<void>;
}): ReactNode {
  const [base, setBase] = useState(initial);
  const [tab, setTab] = useState<Panel>('合规检查');
  const [hits, setHits] = useState<ComplianceHitDto[] | null>(null);
  const [grade, setGrade] = useState<ViralScoreDto | null>(null);
  const [final, setFinal] = useState(false);
  const [checkedFinal, setCheckedFinal] = useState(false);
  const [undo, setUndo] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);

  function fresh(disk: Snapshot, expected: Snapshot): boolean {
    return disk.content === expected.content && disk.updatedAt === expected.updatedAt &&
      (!expected.revision || disk.revision === expected.revision);
  }

  useEffect(() => {
    let live = true;
    void Promise.all([unwrap(window.mediadesk.copy.state(projectId)), unwrap(window.mediadesk.script.read(projectId))])
      .then(([state, disk]) => {
        if (!live) return;
        if (!fresh(disk, initial)) { setInvalid(true); return; }
        if (state.compliance) setHits(state.compliance.hits);
        setGrade(state.viralScore);
        setFinal(state.step === 'final');
      }).catch((e) => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
    // Keep the reviewed baseline fixed until a checked action replaces it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function current(): Promise<void> {
    const disk = await unwrap(window.mediadesk.script.read(projectId));
    if (!fresh(disk, base)) {
      setInvalid(true);
      throw Error('主稿已更新。此面板没有覆盖新稿，请关闭后从当前主稿重新检查。');
    }
  }
  const run = async (name: string, task: () => Promise<void>) => {
    if (busy || invalid) return;
    setBusy(name); setError(''); setMessage('');
    try { await current(); await task(); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const scan = (useAi: boolean, forFinal = false) => run('扫描中…', async () => {
    const state = await unwrap(window.mediadesk.copy.scan({ projectId, text: base.content, useAi, expectedRevision: base.revision }));
    await current();
    setHits(state.hits);
    setCheckedFinal(forFinal);
    setMessage(state.hits.length ? '请逐条核对风险。' : '本次检查未命中风险项，仍需人工核对。');
  });
  async function receiveWrite(text: string, revision?: string) {
    const next = await unwrap(window.mediadesk.script.read(projectId));
    await onWritten();
    if (next.content !== text || (revision && next.revision !== revision)) {
      setInvalid(true);
      throw Error('写入后主稿又被另一窗口更新，请从当前稿件重新检查。');
    }
    setBase(next); setHits(null); setGrade(null); setFinal(false); setCheckedFinal(false);
  }
  const repair = (ids: string[]) => run('修复中…', async () => {
    const result = await unwrap(window.mediadesk.copy.applyFixes({
      projectId, content: base.content, fixIds: ids, expectedRevision: base.revision,
    }));
    await receiveWrite(result.content, result.revision);
    setUndo(result.backupRelPath);
    setMessage('已修复 ' + result.applied + ' 项；旧稿在版本历史里。');
  });
  const restore = () => run('恢复中…', async () => {
    if (!undo) return;
    const target = await unwrap(window.mediadesk.script.readVersion(projectId, undo));
    const text = typeof target === 'string' ? target : target.content;
    const result = await unwrap(window.mediadesk.script.applyVersion(projectId, undo, base.content,
      { content: text, updatedAt: base.updatedAt, revision: base.revision }));
    if (!result.saved) throw Error('恢复未写入。');
    await receiveWrite(text, result.revision);
    setUndo(null); setMessage('已恢复修复前的主稿。');
  });
  const score = () => run('评分中…', async () => {
    const next = await unwrap(window.mediadesk.copy.score(projectId, base.content, base.revision));
    await current();
    setGrade(next);
  });
  const optimize = () => {
    if (!window.confirm('用 AI 优化稿替换目前的主稿？原稿会保留在版本历史。')) return;
    return run('优化中…', async () => {
      const result = await unwrap(window.mediadesk.copy.optimize(projectId, base.content, base.revision));
      await receiveWrite(result.text, result.revision);
      setGrade(result.score); setUndo(null);
      setMessage(result.score ? '优化稿已保存。' : '优化稿已保存，尚未重新打分。');
    });
  };
  const approve = () => run('定稿中…', async () => {
    await unwrap(window.mediadesk.copy.setStep(projectId, 'final', base.content, base.revision));
    setFinal(true); setMessage('已记录这份主稿为定稿。没有发布。');
  });
  const direct = hits?.filter((hit) => !hit.manualOnly).map((hit) => hit.id) ?? [];
  const disabled = Boolean(busy) || invalid || !base.content.trim();
  return <Modal title="主稿检查" testId="studio-review-panel" onClose={() => { if (!busy) onClose(); }}
    footer={<Button variant="secondary" disabled={!!busy} onClick={onClose}>返回主稿</Button>}>
    <div className="row" role="group" aria-label="写稿工具" style={{ flexWrap: 'wrap', gap: 6 }}>
      {tabs.map((name) => <Button key={name} size="sm" variant={tab === name ? 'primary' : 'secondary'}
        aria-pressed={tab === name} disabled={!!busy} onClick={() => setTab(name)}>{name}</Button>)}
    </div>
    {invalid && <p role="alert">此面板对应旧稿，请关闭后从当前主稿重新检查。</p>}
    {error && <p role="alert">{error}</p>}
    {(busy || message) && <p role="status">{busy || message}</p>}
    {tab === '合规检查' && <>
      <p className="text-sm muted">检查当前已保存的主稿。没有命中不代表合规，事实和平台要求仍需人工核对。</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <Button size="sm" disabled={disabled} onClick={() => void scan(false)}>本地扫描</Button>
        <Button size="sm" disabled={disabled} onClick={() => void scan(true)}>AI 深度语境扫描</Button>
        <Button size="sm" disabled={disabled || !direct.length} onClick={() => void repair(direct)}>处理可替换项（{direct.length}）</Button>
        {undo && <Button size="sm" disabled={disabled} onClick={() => void restore()}>撤销本次修复</Button>}
      </div>
      {hits && <ul data-testid="studio-review-hits">{hits.map((hit) => <li key={hit.id}>
        <strong>{hit.matchedText}</strong> · {hit.category}：{hit.reason}
        {hit.manualOnly ? <Button size="sm" variant="ghost" disabled={!!busy} onClick={onClose}>回主稿手动修改</Button>
          : <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void repair([hit.id])}>{hit.safeReplacement ? '替换为 ' + hit.safeReplacement : '删除'}</Button>}
      </li>)}</ul>}
    </>}
    {tab === '文案评分' && <>
      <p className="text-sm muted">用当前稿件评估开头、信息、情绪、口语和转化。优化不会替你发布。</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <Button size="sm" disabled={disabled} onClick={() => void score()}>5 维爆款打分</Button>
        <Button size="sm" disabled={disabled || !grade} onClick={optimize}>优化并写入主稿</Button>
      </div>
      {grade && <div data-testid="studio-review-score">
        <p><strong>{grade.totalScore}</strong> · {grade.gradeLabel} · 约 {grade.estimatedSec} 秒</p>
        <p>{dimensions.map(([key, label]) => label + ' ' + (grade.dimensions[key]?.score ?? '—') + '/20').join(' · ')}</p>
        <ul>{(grade.actionableFixes ?? []).map((fix) =>
          <li key={fix.dimension + fix.issue}>{fix.dimension}：{fix.issue} → {fix.suggestion}</li>)}</ul>
      </div>}
    </>}
    {tab === '确认定稿' && <>
      <p className="text-sm muted">{final ? '已记录定稿。修改主稿后请重新核对。' : '先重新扫描，查看风险，再人工确认本版。'}</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <Button size="sm" disabled={disabled} onClick={() => void scan(false, true)}>定稿前检查</Button>
        {checkedFinal && <Button size="sm" variant="primary" disabled={disabled} onClick={() => void approve()}>
          {hits?.length ? '已核对风险，确认定稿' : '确认这版定稿'}
        </Button>}
      </div>
      {checkedFinal && !!hits?.length && <p role="alert">仍需核对 {hits.length} 项：{Array.from(new Set(hits.map((h) => h.matchedText))).slice(0, 5).join('、')}</p>}
    </>}
  </Modal>;
}
