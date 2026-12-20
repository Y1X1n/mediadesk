import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReading, readingsFor } from '../src/features/editorial/readings.ts';

const source = { id: 'book', text: ' one \n\ntwo?! ', approved: true };
const text = '第 3 条　page\nsummary\n\n01　start\n\n【原稿】\n one \n\n\n【编导拆解】\nnote one\n\n02　finish\n\n【原稿】\ntwo?! \n【编导拆解】\nnote two\n\n回看全篇\nreview';

test('original pieces retain spaces, punctuation and consecutive line breaks', () => {
  const reading = parseReading(source, text);
  assert.equal(reading.number, 3);
  assert.equal(reading.closing, 'review');
  assert.deepEqual(reading.parts.map((p) => p.note), ['note one', 'note two']);
  assert.equal(reading.parts.map((p) => p.original).join(''), source.text);
  for (const bad of [text.replace('?!', '?'), text.replace('02', '03'), text.replace(' one ', 'one'), 'plain']) {
    assert.equal(parseReading(source, bad), undefined);
  }
});

test('a later comparison does not replace a single-work reading', () => {
  const solo = { state: 'completed', works: ['book'], flow: { id: 'B' }, outputs: { analysis: { text } } };
  const comparison = { ...solo, works: ['book', 'other'], outputs: { analysis: { text: 'compare' } } };
  const track = { materials: [source], runs: [comparison, solo], methods: [{ id: 'timing', quotes: [{ id: 'book' }] }] };
  assert.equal(readingsFor(track).get('book').related[0].id, 'timing');
  assert.equal(readingsFor({ ...track, materials: [{ ...source, approved: false }] }).size, 0);
  assert.equal(readingsFor(null).size, 0);
});
