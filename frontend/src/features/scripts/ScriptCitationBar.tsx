import type { ReactNode } from 'react';
import type { CitationSnapshotDto } from '../../shared/types';
import { Button } from '../../components/ui/Button';

interface Props {
  citations: CitationSnapshotDto[];
  onChange: (next: CitationSnapshotDto[]) => void;
  onOpenPicker: () => void;
  draftNote: string;
  onDraftNoteChange: (value: string) => void;
}

const KIND_LABEL: Record<string, string> = {
  fact: '事实', corpus: '语料', breakdown: '拆片', mother: '母片', asset: '素材',
};

export function ScriptCitationBar({
  citations,
  onChange,
  onOpenPicker,
  draftNote,
  onDraftNoteChange,
}: Props): ReactNode {
  return (
    <div className="pb-section" style={{ padding: '10px 12px', marginBottom: 12 }} data-testid="script-citations-bar">
      <div className="v21-citation-chips">
        <Button variant="secondary" size="sm" data-testid="script-citation-open" onClick={onOpenPicker}>
          ＋ 引用素材/语料
        </Button>
        {citations.length === 0 ? (
          <span className="v21-info-text">尚未引用任何 @事实 / @语料 / @拆片 / @素材；可在右侧输入 @ 唤起引用器。</span>
        ) : (
          citations.map((c) => (
            <span key={`${c.kind}:${c.id}`} className="v21-citation-chip" data-testid={`script-citation-${c.kind}-${c.id}`}>
              [{KIND_LABEL[c.kind] ?? c.kind}] {c.title || c.id}
              <button
                type="button"
                aria-label={`移除引用 ${c.title || c.id}`}
                onClick={() => onChange(citations.filter((x) => !(x.kind === c.kind && x.id === c.id)))}
              >
                ✕
              </button>
            </span>
          ))
        )}
        <input
          className="pb-search"
          style={{ marginLeft: 'auto', minWidth: 230 }}
          data-testid="script-at-input"
          placeholder="改稿补充（输入 @ 引用素材/语料）"
          value={draftNote}
          onChange={(e) => {
            const val = e.target.value;
            onDraftNoteChange(val);
            if (val.endsWith('@')) onOpenPicker();
          }}
          onKeyDown={(e) => {
            if (e.key === '@') onOpenPicker();
          }}
        />
      </div>
    </div>
  );
}
