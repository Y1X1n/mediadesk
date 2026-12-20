import type { ScriptAudit } from '../../shared/composition';

export function applyParagraphEdits(source: string, edits: ScriptAudit['edits'], selected: ReadonlySet<string>) {
  const newline = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  let pos = 0;
  return source.replace(/[^\r\n]+/g, line => {
    if (!line.trim()) return line;
    const edit = edits[pos++];
    const text = edit.action !== 'keep' && selected.has('edit-' + edit.index) ? edit.text : line;
    return edit.after && selected.has('after-' + edit.index) ? text + newline.repeat(2) + edit.after : text;
  });
}
