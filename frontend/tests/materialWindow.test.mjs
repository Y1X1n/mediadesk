import test from 'node:test';
import assert from 'node:assert/strict';
import { readMaterialWindow } from '../src/lib/materialWindow.ts';

const sample = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }));
const read = (data) => (offset, limit) => Promise.resolve(data.slice(offset, offset + limit));

test('empty, under, exact and one over page boundaries offer only real next pages', async () => {
  for (const n of [0, 1, 199, 200, 201, 399, 400, 401]) {
    const all = sample(n);
    let visible = [];
    for (let i = 0; i < 4; i++) {
      const { rows, more } = await readMaterialWindow(visible, i > 0, 200, read(all));
      assert.deepEqual(rows, all.slice(0, (i + 1) * 200));
      assert.equal(more, rows.length < n);
      visible = rows;
      if (!more) break;
    }
    assert.deepEqual(visible, all);
  }
});
test('an edit on page two keeps the loaded window instead of jumping to page one', async () => {
  const all = sample(451);
  const { rows, more } = await readMaterialWindow(
    all.slice(0, 400),
    false,
    200,
    read(all.slice(1)),
  );
  assert.equal(rows[388].id, '390');
  assert.equal(rows.length, 400);
  assert.equal(more, true);
});
test('insertion or removal before the cursor reconciles against the current ordered prefix', async () => {
  const rows = sample(12),
    visible = rows.slice(0, 4);
  for (const data of [[{ id: 'added' }, ...rows], rows.slice(1), rows.slice(0, 3)]) {
    const result = await readMaterialWindow(visible, true, 4, read(data));
    assert.deepEqual(result.rows, data.slice(0, 8));
    assert.equal(result.more, data.length > 8);
  }
});
test('an append reads just one anchored page and an error is not an empty list', async () => {
  const rows = sample(12),
    old = rows.slice(0, 4),
    calls = [];
  await readMaterialWindow(old, true, 4, async (offset, limit) => {
    calls.push([offset, limit]);
    return rows.slice(offset, offset + limit);
  });
  assert.deepEqual(calls, [[3, 6]]);
  await assert.rejects(
    readMaterialWindow(old, true, 4, async () => {
      throw Error('read failed');
    }),
    /read failed/,
  );
  assert.deepEqual(old, rows.slice(0, 4));
});
