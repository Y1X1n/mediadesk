import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { apiPost } from '../lib/api';
import {
  clearHumanAction,
  retryHumanAction,
  subscribeHumanAction,
  type HumanActionDetail,
} from '../lib/human-action';
import { Icon } from './Icons';

export function HumanActionBanner(): ReactNode {
  const [detail, setDetail] = useState<HumanActionDetail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribeHumanAction(setDetail), []);

  if (detail === null) {
    return null;
  }

  const foreground = async (): Promise<void> => {
    setBusy(true);
    try {
      await apiPost('/api/browser/launch', { foreground: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="human-action-banner" data-testid="human-action-banner" role="alert">
      <span className="human-action-icon">
        <Icon name="alert" size={16} />
      </span>
      <div className="human-action-body">
        <strong>需要你手动处理：{detail.platform}</strong>
        <span>{detail.reason}。请打开专用 Chrome 窗口完成登录或验证，完成后点击重试。</span>
      </div>
      <div className="human-action-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void foreground()}
        >
          把专用 Chrome 切到前台
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            clearHumanAction();
            retryHumanAction();
          }}
        >
          我已完成，重试
        </button>
      </div>
    </div>
  );
}
