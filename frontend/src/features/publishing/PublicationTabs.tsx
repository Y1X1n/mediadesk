import type { PublishTab } from './publicationPolicy';

interface PublicationTabsModel {
  tab: PublishTab;
  setTab: React.Dispatch<React.SetStateAction<PublishTab>>;
  mode: "wechat" | "full";
}

export function PublicationTabs({ model }: { model: PublicationTabsModel }) {
  const { tab, setTab, mode } = model;
  return (
    <div className="publish-tabs">
        <button
          type="button"
          className={`chip${tab === 'wechat' ? ' is-on' : ''}`}
          aria-pressed={tab === 'wechat'} onClick={() => setTab('wechat')}
        >
          公众号
        </button>
        {mode === 'wechat' ? null : (
          <>
            <button
              type="button"
              className={`chip${tab === 'platform' ? ' is-on' : ''}`}
              aria-pressed={tab === 'platform'} onClick={() => setTab('platform')}
            >
              多平台导出
            </button>
            <button
              type="button"
              className={`chip${tab === 'review' ? ' is-on' : ''}`}
              aria-pressed={tab === 'review'} onClick={() => setTab('review')}
            >
              数据复盘
            </button>
          </>
        )}
      </div>
  );
}
