import type { ReactNode } from 'react';
import { useState } from 'react';
import { PublishPage } from './PublishPage';
import { CardsStudioPage } from './CardsStudioPage';

export function WechatCardsPage(): ReactNode {
  const [tab, setTab] = useState<'wechat' | 'cards'>('wechat');
  return (
    <div
      data-testid="page-wechat-cards"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <div className="wechat-cards-tabs">
        <button
          type="button"
          className={tab === 'wechat' ? 'is-active' : ''}
          onClick={() => setTab('wechat')}
        >
          公众号排版发布
        </button>
        <button
          type="button"
          className={tab === 'cards' ? 'is-active' : ''}
          data-testid="wechat-cards-tab"
          onClick={() => setTab('cards')}
        >
          3:4 小绿书贴图
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {tab === 'wechat' ? <PublishPage mode="wechat" /> : <CardsStudioPage />}
      </div>
    </div>
  );
}
