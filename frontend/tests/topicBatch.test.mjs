import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTopicBatch, createTopicJournal } from '../src/lib/topicBatch.ts';

function backup() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
    dump: () => JSON.stringify([...data]),
  };
}
test('only confirmed failures are selected; missing, duplicate and unknown results never inflate successes', () => {
  const bad = classifyTopicBatch(
    ['a', 'b', 'c', 'd'],
    [
      { referenceId: 'b', ok: false, error: '稍后再试' },
      { referenceId: 'a', ok: true },
      { referenceId: 'c', ok: true },
      { referenceId: 'c', ok: false },
      { referenceId: 'alien', ok: false },
    ],
  );
  assert.deepEqual(bad, [
    { referenceId: 'b', unknown: false, error: '稍后再试' },
    { referenceId: 'c', unknown: true },
    { referenceId: 'd', unknown: true },
  ]);
});
test('pending lock, reset and failure-only recovery survive remounts without persisting content', () => {
  const storage = backup(),
    j = createTopicJournal('demo', storage);
  const notifications = [];
  const cleanup = j.subscribe(() => notifications.push(j.getSnapshot().running));
  assert.equal(j.begin([]), false);
  assert.equal(j.begin(['a', 'a']), false);
  assert.equal(j.begin(Array.from({ length: 11 }, (_, i) => String(i))), false);
  assert.equal(j.begin(['a', 'b']), true);
  assert.equal(j.begin(['b']), false);
  j.dismiss();
  assert.equal(j.getSnapshot().running, true);
  j.finish([
    { referenceId: 'a', ok: true },
    { referenceId: 'b', ok: false, error: '不应保留的正文和诊断' },
  ]);
  assert.deepEqual(notifications, [true, false]);
  cleanup();
  assert.ok(!storage.dump().includes('不应保留'));
  assert.deepEqual(createTopicJournal('other', storage).getSnapshot().issues, []);
  const again = createTopicJournal('demo', storage);
  assert.deepEqual(again.getSnapshot().issues, [{ referenceId: 'b', unknown: false }]);
  again.begin(['b']);
  again.finish([{ referenceId: 'b', ok: true }]);
  assert.deepEqual(createTopicJournal('demo', storage).getSnapshot().issues, []);
});
test('a full refresh during a request is uncertain, not an automatic retry', () => {
  const s = backup(),
    j = createTopicJournal('demo', s);
  j.begin(['a']);
  const fresh = createTopicJournal('demo', s);
  assert.deepEqual(fresh.getSnapshot(), {
    running: false,
    issues: [{ referenceId: 'a', unknown: true }],
    volatile: false,
  });
  fresh.dismiss();
  assert.equal(createTopicJournal('demo', s).getSnapshot().issues.length, 0);
});
test('broken storage is nonfatal and cannot deliver a stale error as a suggestion', () => {
  const s = backup();
  s.setItem('mediadesk:topics:last:v1:demo', 'not JSON');
  const j = createTopicJournal('demo', s);
  assert.deepEqual(j.getSnapshot().issues, []);
  s.setItem = () => {
    throw Error('quota');
  };
  assert.equal(j.begin(['x']), true);
  j.finish([{ referenceId: 'x', ok: false }]);
  assert.equal(j.getSnapshot().volatile, true);
  assert.equal(j.getSnapshot().issues[0].referenceId, 'x');
  assert.deepEqual(createTopicJournal('demo', s).getSnapshot().issues, []);
});
