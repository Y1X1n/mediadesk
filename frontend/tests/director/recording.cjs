const title = '录口播，先换麦还是先挪手机？';
const goal = '手机收音，怎么在同一个房间比较远近两次录音？';
const original = '开场先留一秒安静，再让观众听两遍。';
const draft = [
  '录口播，先别急着买麦克风。把手机挪个位置，跟我做一次试听。',
  '手机先放在桌子那头，用平常说话的声音念一句：“窗外的雨停了。”',
  '现在把手机挪近一点。房间不换，录音设置不动，还是这句话：“窗外的雨停了。”',
  '戴上耳机，把两段连着放。哪一段的人声更清楚？哪一段的房间声更明显？',
  '先挑出你更喜欢的那一段，记下手机的位置。下次开拍，就从这个距离试起。'
].join('\n\n');
const question = '同一个房间里人声为什么听着不一样';
const quote = '固定同一句台词只改变收音距离';
const other = '两段试音分别在街边和录音棚完成';
const imported = '给试听的人留出一小段安静的时间';
const url = 'https://www.douyin.com/video/1001';
const examples = [
  ['手机收音｜只移动手机', '1\n00:00:01,000 --> 00:00:03,400\n' + question +
    '？\n\n2\n00:00:03,500 --> 00:00:08,100\n' + quote + '，请听完再选择。\n', url],
  ['手机收音｜两地试音', '录音环境也会变。\n\n' + other + '，使用了不同的设备和录音参数。', 'https://www.tiktok.com/@sandbox/video/1002'],
  ['手机收音｜器材清单', '手机收音｜器材清单', 'https://x.com/sandbox/status/1003'],
];

async function addReferences(api) {
  for (const [title, text, url] of examples) {
    await api('radar.importText', { title, text, url });
  }
}

async function saveReviewedHistory(api, projectId) {
  const [title, text] = examples[0];
  const saved = await api('director.save', projectId, {
    revision: 0,
    topic: { question: goal, audience: '口播作者', angle: '对照试听', signal: question },
    references: [{ title, url, text, why: '同一句台词的两次录音' }],
    beats: Array.from({ length: 4 }, () => ({ move: '比较两次收音', quote, url })),
    facts: '在同一房间录下两组声音｜试音记录',
  }, 'approveStructure');
  if (!saved.structureReady) throw new Error('Missing reviewed history');
}

module.exports = { addReferences, saveReviewedHistory, title, goal, original, draft, examples, quote, imported, url };
