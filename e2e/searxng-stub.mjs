import { createServer } from 'node:http';

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1:8892');
  if (url.pathname === '/search') {
    const query = url.searchParams.get('q') ?? '';
    if (url.searchParams.get('format') !== 'json') {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('format=json required');
      return;
    }
    const payload = {
      query,
      results: [
        {
          title: '门店引流成本账本：300 元投放实测',
          url: 'https://example.com/store-ads-ledger',
          content: '同城门店小预算投放的真实账本与到店转化复盘。',
          engine: 'bing',
        },
        {
          title: '小店老板的第一视角：一天真实开店流程',
          url: 'https://example.com/store-owner-day',
          content: '从备货到闭店，记录真实门店运营与客户反馈。',
          engine: 'google',
        },
        {
          title: '失败复盘：为什么低价引流留不住客人',
          url: 'https://example.com/low-price-failure',
          content: '三个真实门店的低价引流失败样本与复购数据。',
          engine: 'duckduckgo',
        },
      ],
    };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

server.listen(8892, '127.0.0.1', () => {
  console.log('[searxng-stub] listening on 127.0.0.1:8892');
});
