// No test dependencies: node --test frontend/tests/scriptDraft.test.mjs (Node 24).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bindScriptDrafts,
  scriptSaveDecision,
  sameScript,
  recoverScript,
  rememberScript,
  finishSave,
  beginScriptWrite,
  pendingScriptWrite,
} from '../src/lib/scriptDraft.ts';

const disk = { content: '磁盘主稿', updatedAt: '2026-01-01T00:00:00Z' };

test('an assisted draft remains manual until explicitly saved and stays scoped to its base', () => {
  const drafts = new Map();
  rememberScript(drafts, 'a', '修改版', disk.content, disk.updatedAt, [], true, true);
  const draft = recoverScript(drafts.get('a'), disk);
  assert.ok(draft.manual && draft.assisted);
  assert.ok(!recoverScript(drafts.get('a'), { ...disk, content: '另一份稿' }).assisted);
  finishSave(drafts, 'a', draft.content, 'v2', disk.content);
  assert.ok(!drafts.has('a'));
});

test('project and source version both scope a draft', () => {
  const drafts = new Map();
  rememberScript(drafts, 'a', '正在编辑', disk.content, disk.updatedAt, [], true);
  assert.equal(recoverScript(drafts.get('a'), disk).content, '正在编辑');
  assert.equal(recoverScript(drafts.get('a'), disk).manual, true);
  assert.equal(recoverScript(drafts.get('b'), disk).content, disk.content);
  assert.equal(sameScript(disk, '同时间不同稿', disk.updatedAt), false);
  assert.equal(sameScript(disk, disk.content, null), false);
});

test('two external edits retain both earlier drafts until separately discarded', () => {
  const drafts = new Map();
  rememberScript(drafts, 'a', '旧稿甲', disk.content, disk.updatedAt, [], true);
  const b = { ...disk, content: '外部第二稿' };
  const first = recoverScript(drafts.get('a'), b);
  assert.deepEqual(first.previous, ['旧稿甲']);
  rememberScript(drafts, 'a', '旧稿乙', b.content, b.updatedAt, first.previous, true);
  const c = { ...disk, content: '外部第三稿' };
  const second = recoverScript(drafts.get('a'), c);
  assert.equal(second.content, c.content);
  assert.deepEqual(second.previous, ['旧稿乙', '旧稿甲']);
  rememberScript(drafts, 'a', c.content, c.content, c.updatedAt, second.previous.slice(1), true);
  assert.deepEqual(recoverScript(drafts.get('a'), c).previous, ['旧稿甲']);
  rememberScript(drafts, 'a', c.content, c.content, c.updatedAt, [], true);
  assert.equal(drafts.size, 0);
});

test('a delayed write rebases later keystrokes without serializing other projects', async () => {
  const drafts = new Map();
  rememberScript(drafts, 'a', '第一次', disk.content, disk.updatedAt, [], false);
  const complete = beginScriptWrite(drafts, 'a');
  assert.equal(beginScriptWrite(drafts, 'a'), null);
  assert.equal(pendingScriptWrite(drafts, 'b'), undefined);
  const loading = pendingScriptWrite(drafts, 'a');
  rememberScript(drafts, 'a', '第二次', disk.content, disk.updatedAt, [], false);
  finishSave(drafts, 'a', '第一次', 'v2', disk.content);
  complete();
  await loading;
  assert.deepEqual(recoverScript(drafts.get('a'), { content: '第一次', updatedAt: 'v2' }), {
    content: '第二次',
    previous: [],
    manual: false,
  });
  const other = beginScriptWrite(drafts, 'a');
  complete();
  assert.ok(pendingScriptWrite(drafts, 'a'));
  other();
  assert.equal(pendingScriptWrite(drafts, 'a'), undefined);
});

test('reverting during a write is still an edit relative to the submitted version', () => {
  const drafts = new Map();
  rememberScript(drafts, 'a', '提交中', disk.content, disk.updatedAt, [], false);
  const done = beginScriptWrite(drafts, 'a');
  rememberScript(drafts, 'a', disk.content, disk.content, disk.updatedAt, [], false);
  finishSave(drafts, 'a', '提交中', 'v2', disk.content);
  done();
  assert.equal(
    recoverScript(drafts.get('a'), { content: '提交中', updatedAt: 'v2' }).content,
    disk.content,
  );
});

test('successful save clears the close warning but never erases a conflict copy', () => {
  const drafts = new Map();
  for (const previous of [[], ['保留旧稿']]) {
    rememberScript(drafts, 'a', '已保存', disk.content, disk.updatedAt, previous, true);
    const done = beginScriptWrite(drafts, 'a');
    finishSave(drafts, 'a', '已保存', 'v2', disk.content);
    done();
    rememberScript(drafts, 'a', '已保存', '已保存', 'v2', previous, false);
    assert.equal(drafts.has('a'), !!previous.length);
    assert.deepEqual(
      recoverScript(drafts.get('a'), { content: '已保存', updatedAt: 'v2' }).previous,
      previous,
    );
  }
});

const project = { id: 'a', accountId: 'ops', createdAt: 'v1' };

function temporarySession() {
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => data.delete(key),
    setItem: (key, value) => data.set(key, value),
  };
  return { tab: 'first-tab', storage, data };
}

function restore(session, root = 'workspace', meta = project) {
  const drafts = new Map();
  bindScriptDrafts(drafts, root, [meta], session);
  return drafts;
}

test('a refreshed window restores manual work only for the same project and owner', () => {
  const session = temporarySession();
  const drafts = restore(session);
  assert.equal(rememberScript(drafts, 'a', '口播', disk.content, disk.updatedAt, [], true), true);
  assert.deepEqual(recoverScript(restore(session).get('a'), disk), {
    content: '口播', manual: true, previous: [],
  });
  assert.equal(restore({ ...session, tab: 'popup' }).size, 0);
  assert.equal(restore(session, 'other').size, 0);
  for (const change of [{ id: 'b' }, { accountId: 'other' }, { createdAt: 'v2' }]) {
    assert.equal(restore(session, 'workspace', { ...project, ...change }).size, 0);
  }
  bindScriptDrafts(drafts, 'workspace', [], session);
  assert.equal(drafts.size, 0);
  assert.equal(restore(session).size, 0);
});

test('save cleans up the current copy; a different disk edit is kept separately', () => {
  const session = temporarySession();
  const drafts = restore(session);
  rememberScript(drafts, 'a', '修改', disk.content, disk.updatedAt, [], true);
  const external = recoverScript(restore(session).get('a'), { ...disk, content: '外部' });
  assert.equal(external.content, '外部');
  assert.deepEqual(external.previous, ['修改']);
  rememberScript(drafts, 'a', '第二稿', '外部', disk.updatedAt, external.previous, true);
  finishSave(drafts, 'a', '第二稿', 'v2', '外部');
  assert.deepEqual(restore(session).get('a').previous, ['修改']);
  rememberScript(drafts, 'a', '第二稿', '第二稿', 'v2', [], true);
  assert.equal(restore(session).size, 0);
});

test('quota and corrupt data do not replace the current draft with stale work', () => {
  const session = temporarySession();
  const drafts = restore(session);
  rememberScript(drafts, 'a', '旧稿', disk.content, disk.updatedAt, [], true);
  const key = [...session.data.keys()][0];
  for (const raw of ['{', '{"manual":true}', '{"previous":[1]}']) {
    session.storage.setItem(key, raw);
    assert.equal(restore(session).size, 0);
  }
  session.storage.setItem = () => { throw new Error('quota'); };
  assert.equal(rememberScript(drafts, 'a', '新稿', disk.content, disk.updatedAt, [], true), false);
  assert.equal(drafts.get('a').content, '新稿');
  assert.equal(session.data.size, 0);
});

test('retries check exact disk text without double-writing or overwriting outside edits', () => {
  const decide = (current) => scriptSaveDecision(current, '新稿', disk.content, disk.updatedAt);
  assert.equal(decide(disk), 'write');
  assert.equal(decide({ ...disk, content: '新稿' }), 'matched');
  assert.equal(decide({ content: '新稿', updatedAt: 'v2' }), 'matched');
  assert.equal(decide({ ...disk, content: '新稿 ' }), 'conflict');
  assert.equal(decide({ ...disk, updatedAt: 'v2' }), 'conflict');
});

test('a refresh during Studio debounce restores a manual draft without auto-committing it', () => {
  const session = temporarySession();
  const drafts = restore(session);
  rememberScript(drafts, 'a', '键入中', disk.content, disk.updatedAt, [], false);
  assert.equal(drafts.get('a').manual, false);
  const recovered = recoverScript(restore(session).get('a'), disk);
  assert.equal(recovered.content, '键入中');
  assert.equal(recovered.manual, true);
  finishSave(drafts, 'a', '键入中', 'v2', disk.content);
  assert.equal(restore(session).size, 0);
});
