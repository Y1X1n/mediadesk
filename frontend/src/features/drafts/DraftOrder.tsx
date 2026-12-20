import { useState } from 'react';

export function getParagraphs(content: string) {
  return Array.from(content.matchAll(/[^\r\n]+/g))
    .filter((m) => m[0].trim())
    .map((m) => ({
      text: m[0],
      start: m.index!,
      end: m.index! + m[0].length,
    }));
}
type Segment = ReturnType<typeof getParagraphs>[number];

export function DraftOrder({
  items,
  cursor,
  content,
  jump,
  apply,
  disabled,
}: {
  items: Segment[];
  cursor: number;
  content: string;
  disabled: boolean;
  jump: (start: number, end: number) => void;
  apply: (next: string, pos: number) => void;
}) {
  const [drag, setDrag] = useState<number>();
  if (!items.length) return null;
  const move = (src: number, dest: number) => {
    if (disabled || src === dest || !items[src] || !items[dest]) return;
    const order = items.map((item) => item.text);
    order.splice(dest, 0, ...order.splice(src, 1));
    let pos = 0,
      next = '',
      start = 0;
    items.forEach((item, i) => {
      next += content.slice(pos, item.start);
      if (i === dest) start = next.length;
      next += order[i];
      pos = item.end;
    });
    apply(next + content.slice(pos), start);
  };
  return (
    <section className="draft-order" aria-label="段落编排">
      <header>
        段落编排 <small>拖动换序</small>
      </header>
      {items.map((item, i) => (
        <div
          key={i}
          className={cursor >= item.start && cursor <= item.end ? 'chosen' : ''}
          draggable={!disabled}
          onDragStart={(e) => {
            setDrag(i);
            e.dataTransfer.setData('application/x-mediadesk-order', String(i));
          }}
          onDragEnd={() => setDrag(undefined)}
          onDragOver={(e) => {
            if (drag !== undefined) e.preventDefault();
          }}
          onDrop={(e) => {
            if (drag !== undefined) {
              e.preventDefault();
              move(drag, i);
              setDrag(undefined);
            }
          }}
        >
          <button title={item.text} onClick={() => jump(item.start, item.end)}>
            <small>{i + 1}</small> {item.text}
          </button>
          <button
            disabled={disabled || !i}
            onClick={() => move(i, i - 1)}
            aria-label={'上移主稿第' + (i + 1) + '段'}
          >
            ↑
          </button>
          <button
            disabled={disabled || i === items.length - 1}
            onClick={() => move(i, i + 1)}
            aria-label={'下移主稿第' + (i + 1) + '段'}
          >
            ↓
          </button>
        </div>
      ))}
    </section>
  );
}
