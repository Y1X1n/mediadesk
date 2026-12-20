import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import type {
  ReferenceSourceDto
} from '../../shared/types';
import type { PageKey } from '../../state/AppContext';

interface RadarFiltersModel {
  searchRef: React.RefObject<HTMLInputElement | null>;
  keyword: string;
  setKeyword: React.Dispatch<React.SetStateAction<string>>;
  source: "all" | ReferenceSourceDto | "archive";
  setSource: React.Dispatch<React.SetStateAction<"all" | ReferenceSourceDto | "archive">>;
  SOURCE_LABELS: Record<string, string>;
  sort: string;
  setSort: React.Dispatch<React.SetStateAction<string>>;
  starredOnly: boolean;
  setStarredOnly: React.Dispatch<React.SetStateAction<boolean>>;
  lowFansOnly: boolean;
  setLowFansOnly: React.Dispatch<React.SetStateAction<boolean>>;
  filterActive: boolean;
  clearFilters: () => void;
  searchReady: boolean;
  setShowSearch: React.Dispatch<React.SetStateAction<boolean>>;
  setPage: (page: PageKey) => void;
}

export function RadarFilters({ model }: { model: RadarFiltersModel }) {
  const { searchRef, keyword, setKeyword, source, setSource, SOURCE_LABELS, sort, setSort, starredOnly, setStarredOnly, lowFansOnly, setLowFansOnly, filterActive, clearFilters, searchReady, setShowSearch, setPage } = model;
  return (
    <div className="radar-toolbar">
        <input
          className="input"
          style={{ maxWidth: 240 }}
          ref={searchRef} type="search" aria-label="搜索标题、作者或正文" value={keyword}
          placeholder="搜索标题、作者或正文"
          onChange={(event) => setKeyword(event.target.value)}
        />
        <select
          className="select"
          style={{ width: 140 }}
          value={source}
          aria-label="来源筛选"
          onChange={(event) => {
            const value = event.target.value;
            setSource(value === 'all' ? 'all' : (value as ReferenceSourceDto | 'archive'));
          }}
        >
          <option value="all">全部来源</option>
          <option value="archive">旧素材归档</option>
          {Object.entries(SOURCE_LABELS).filter(([key]) => key !== 'laowangba' && key !== 'discover_sync').map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="select"
          style={{ width: 130 }}
          value={sort}
          aria-label="排序方式"
          data-testid="radar-sort"
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="latest">最新入库</option>
          <option value="likes">点赞最多</option>
          <option value="collects">收藏最多</option>
          <option value="lowfan">低粉爆款</option>
          <option value="engage">互动率最高</option>
          <option value="collectRate">收藏率最高</option>
        </select>
        <button
          type="button"
          className={`chip${starredOnly ? ' is-on' : ''}`}
          aria-pressed={starredOnly} onClick={() => setStarredOnly((value) => !value)}
        >
          收藏
        </button>
        <button
          type="button"
          className={`chip${lowFansOnly ? ' is-on' : ''}`}
          aria-pressed={lowFansOnly} onClick={() => setLowFansOnly((value) => !value)}
        >
          低粉高赞
        </button>
        {filterActive ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>清除筛选</Button>
        ) : null}
        <div className="spacer" />
        <Button
          variant="secondary"
          size="sm"
          disabled={!searchReady}
          title={searchReady ? '联网搜索热点与对标' : '需要先在设置页启用 DeepSeek 工具并配置密钥'}
          onClick={() => setShowSearch(true)}
        >
          <Icon name="radar" size={13} />
          DeepSeek 搜索
        </Button>
        {searchReady ? null : (
          <button
            type="button"
            className="text-xs muted"
            style={{ background: 'none' }}
            onClick={() => setPage('settings')}
          >
            去启用
          </button>
        )}
      </div>
  );
}
