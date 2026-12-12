import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMediaPaths } from '../src/components/media/original.ts';

test('quoted semicolons remain inside the path even with CRLF and mixed separators', () => {
  assert.deepEqual(parseMediaPaths('  "E:\\甲;片名.mp4" ; E:\\乙.mp4\r\n"/tmp/丙 1.wav"\n'), [
    'E:\\甲;片名.mp4',
    'E:\\乙.mp4',
    '/tmp/丙 1.wav',
  ]);
});
test('unbalanced Explorer quotes do not partially import other files', () => {
  assert.equal(parseMediaPaths('C:\\甲.mp4\n"E:\\乙;片名.mp4'), null);
  assert.equal(parseMediaPaths('"甲\n乙"'), null);
  assert.deepEqual(parseMediaPaths(' ; \n'), []);
});
