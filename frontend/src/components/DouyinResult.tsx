import type { ResolvedContentItemDto } from '../shared/types';
import { Button } from './ui/Button';
import { useToast } from './ui/Toast';
import '../styles/douyin.css';

// The backend independently validates the scheme, authority, path and redirects.
export function isDouyinInput(input: string) {
  const tokens = Array.from(input.matchAll(/[a-z][a-z\d+.-]*:\/\/([^/?#\s]+)/gi));
  return /douyin\.com/i.test(input) || tokens.some((token) => /douyin/i.test(token[1]));
}

export function DouyinResult({ item }: { item: ResolvedContentItemDto }) {
  const toast = useToast();
  const details = Boolean(item.title || item.description || item.author || item.durationSec != null ||
    Object.values(item.metrics).some((value) => value != null));
  const restricted = item.pageStatus === 'restricted';
  const metrics = [
    ['赞', item.metrics.likes],
    ['收藏', item.metrics.collects],
    ['评论', item.metrics.comments],
    ['分享', item.metrics.shares],
    ['播放', item.metrics.views],
  ] as const;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.canonicalUrl);
      toast.notify('作品链接已复制。', 'success');
    } catch {
      toast.notify('请选中作品链接手动复制。', 'info');
    }
  };

  return (
    <section className="dy-result" data-testid="douyin-result" aria-label="抖音直连结果">
      <header>
        <strong>抖音直连</strong>
        <span>{restricted ? '访问受限' : '仅请求抖音公开信息'}</span>
      </header>
      <div className="dy-steps" role="status">
        <span data-read={!!item.itemId}>作品号<b>{item.itemId ? '已定位' : '未定位'}</b></span>
        <span data-read={details}>作品信息<b>{details ? '已读取' : '未读到'}</b></span>
        <span data-read={!!item.transcript}>公开字幕<b>{item.transcript ? '可用' : '未读到'}</b></span>
      </div>
      {item.title && (
        <div>
          <small>{item.titleSource === 'douyin_open' ? '来自抖音开放平台' : '来自抖音公开页'}</small>
          <p className="dy-title">{item.title}</p>
        </div>
      )}
      {item.shareTitle && (
        <div className="dy-share">
          <small>来自分享文案 · 未经页面核实</small>
          <p>{item.shareTitle}</p>
        </div>
      )}
      {item.author && <p>作者：{item.author}</p>}
      {item.description && item.description !== item.title && <p>简介：{item.description}</p>}
      <div className="dy-numbers">
        {item.durationSec != null && <span>时长 {item.durationSec} 秒</span>}
        {metrics.map(([name, value]) =>
          value == null ? null : <span key={name}>{name} {value.toLocaleString('zh-CN')}</span>,
        )}
      </div>
      {item.itemId && (
        <div className="dy-url">
          <span>{item.canonicalUrl}</span>
          <Button size="sm" variant="ghost" onClick={() => void copy()}>复制链接</Button>
        </div>
      )}
      {item.missingHints.length > 0 && (
        <div className="dy-hints">
          {item.missingHints.map((hint) => <p key={hint}>{hint}</p>)}
        </div>
      )}
    </section>
  );
}
