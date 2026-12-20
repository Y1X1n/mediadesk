import assert from 'node:assert/strict';
import test from 'node:test';
import { applyParagraphEdits } from '../src/features/drafts/paragraphEdits.ts';

test('selective review keeps original blank lines, surrounding spaces and untouched paragraphs', () => {
  const source = '  开场  \r\n  \r\n测试\r\n\r\n收尾\r\n';
  const edits = [
    { index: 1, action: 'keep', text: '', after: '补一句' },
    { index: 2, action: 'change', text: '试听', after: '再听一次' },
    { index: 3, action: 'fill', text: '【待填：对比条件】' },
  ];
  const apply = (...ids) => applyParagraphEdits(source, edits, new Set(ids));
  assert.equal(apply(), source);
  assert.equal(apply('edit-1'), source);
  assert.equal(apply('after-1'), source.replace('开场  ', '开场  \r\n\r\n补一句'));
  assert.equal(apply('edit-2', 'after-2'), source.replace('测试', '试听\r\n\r\n再听一次'));
  assert.equal(apply('edit-3'), source.replace('收尾', '【待填：对比条件】'));
});
