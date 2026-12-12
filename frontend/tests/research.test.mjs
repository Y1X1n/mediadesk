import test from 'node:test';
import assert from 'node:assert/strict';
import { webAddress, orderResearch, reconcileResearch } from '../src/lib/research.ts';

const url = (id) => 'https://example.invalid/article/' + id;
const article = (rank, title, source) => ({rank, title, source, url: url(rank), snippet: '摘要'});
const items = [article(2, '文章2', '甲'), article(1, '文章11', '乙'), article(3, '文章3', '甲')];

test('ranking and Chinese title/source orders deduplicate without changing selection identity', () => {
  const input = [...items, items[0], {...items[1], url: ' '}, {...items[1], url: 'about:blank'}];
  const ranked = orderResearch(input, 'rank');
  assert.deepEqual(ranked.map((item) => item.rank), [1,2,3]);
  assert.deepEqual(orderResearch(input, 'title').map((item) => item.rank), [2,3,1]);
  assert.deepEqual(orderResearch(input, 'source').map((item) => item.rank), [2,3,1]);
  assert.equal(input[0].rank, 2);
  assert.equal(webAddress(url(1)), true);
  assert.equal(webAddress('not a URL'), false);
});

test('receipts match by requested URL; failure or missing identity wins over a misleading success', () => {
  const response = {
    saved: [
      {url: url(3), referenceId:'id3',existing:true},
      {url: url(2), referenceId:'id2'},
      {url: url(1), referenceId:'id1'},
      {url: url(4), referenceId:''},
      {url: url(9), referenceId:'unrequested'},
    ],
    failed: [{url:url(2),message:'全文未抓取'}],
  };
  const receipt = reconcileResearch([1,2,3,4,5].map(url), response);
  assert.deepEqual([...receipt.saved.keys()], [url(1),url(3)]);
  assert.deepEqual([...receipt.failed.keys()], [url(2),url(4),url(5)]);
  assert.match(receipt.text, /已入库 1 篇，库中已有 1 篇/);
  assert.match(receipt.text, /1 篇入库失败，2 篇待核对/);
  const failure = reconcileResearch([url(2)],response);
  assert.equal(failure.saved.size,0);
  assert.doesNotMatch(failure.text,/已入库|已保存/);
});
