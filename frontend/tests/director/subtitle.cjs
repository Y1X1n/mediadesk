const assert = require('node:assert/strict');
const { imported } = require('./recording.cjs');

async function controlFileRead(page) {
  await page.addInitScript(() => {
    const read = File.prototype.text;
    Object.defineProperty(File.prototype, 'text', { value() {
      if (this.name !== '合成导入片段.srt') return read.call(this);
      return new Promise((resolve, reject) => {
        window.releaseDirectorImport = fail => {
          delete window.releaseDirectorImport;
          if (fail) reject(new Error('合成字幕读取失败'));
          else resolve(read.call(this));
        };
      });
    } });
  });
}

async function importSubtitle(page, dock, imports) {
  const click = name => dock.getByRole('button', { name, exact: true }).click();
  await dock.getByText('导入作品链接或字幕', { exact: true }).click();
  await dock.getByLabel('作品链接', { exact: true }).fill('https://weixin.qq.com/sph/fixture-new');
  await dock.getByLabel('字幕文件（可选）', { exact: true }).setInputFiles({
    name: '合成导入片段.srt', mimeType: 'text/plain',
    buffer: Buffer.from('1\n00:00:01,000 --> 00:00:07,000\n' + imported + '，再回到开头的问题。两次录音都保留完整的开场。\n'),
  });
  await click('导入并选用');
  await page.waitForFunction(() => typeof window.releaseDirectorImport === 'function');
  assert.equal(await dock.getByLabel('项目', { exact: true }).isDisabled(), true, 'project must stay locked while reading a selected file');
  assert.equal(await dock.getByRole('button', { name: '返回工作台' }).isDisabled(), true);
  await page.keyboard.press('Escape');
  assert.equal(await dock.isVisible(), true);
  assert.equal(imports(), 0);
  await page.evaluate(() => window.releaseDirectorImport(true));
  await dock.getByRole('alert').getByText('合成字幕读取失败', { exact: true }).waitFor();
  assert.equal(await dock.getByLabel('项目', { exact: true }).isEnabled(), true, 'failed file read should release the lock');
  assert.equal(imports(), 0);
  await click('导入并选用');
  await page.waitForFunction(() => typeof window.releaseDirectorImport === 'function');
  await page.evaluate(() => window.releaseDirectorImport());
  await dock.getByLabel('当前项目素材').locator('article').getByText('合成导入片段', { exact: true }).waitFor();
  assert.equal(imports(), 1);
}

module.exports = { controlFileRead, importSubtitle };
