// A lookahead row distinguishes an exact page from a page with a successor.
// Repeat the anchor on append so a concurrent insertion or removal cannot
// silently skip an item. Reload the visible prefix only if it moved.
export async function readMaterialWindow<T extends { id: string }>(
  visible: T[],
  append: boolean,
  pageSize: number,
  read: (offset: number, limit: number) => Promise<T[]>,
) {
  if (append && visible.length) {
    const page = await read(visible.length - 1, pageSize + 2);
    if (page[0]?.id === visible.at(-1)?.id) {
      const rows = [...visible, ...page.slice(1, pageSize + 1)];
      if (new Set(rows.map((row) => row.id)).size === rows.length) {
        return { rows, more: page.length > pageSize + 1 };
      }
    }
  }
  const limit = Math.max(1, Math.ceil(visible.length / pageSize) + (append ? 1 : 0)) * pageSize;
  const page = await read(0, limit + 1);
  return { rows: page.slice(0, limit), more: page.length > limit };
}
