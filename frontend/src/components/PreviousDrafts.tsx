import type { ReactNode } from 'react';
import { Button } from './ui/Button';

export function PreviousDrafts({
  items,
  discard,
}: {
  items: string[];
  discard: (i: number) => void;
}): ReactNode {
  return items.map((draft, index) => (
    <details className="writer-recovery" key={index}>
      <summary>
        主稿已在别处更新。查看此前未保存的文案{items.length > 1 ? ' ' + (index + 1) : ''}
      </summary>
      <p className="text-sm muted">
        这份旧稿没有覆盖当前主稿。需要的部分可以复制到正在编辑的版本。
      </p>
      <textarea
        aria-label="此前未保存的文案"
        className="textarea"
        readOnly
        value={draft}
        rows={5}
      />
      <Button size="sm" onClick={() => discard(index)}>
        舍弃旧稿
      </Button>
    </details>
  ));
}
