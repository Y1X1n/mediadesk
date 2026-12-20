import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { DeepseekSearchItemDto } from '../../shared/types';

interface RadarSearchDialogModel {
  setShowSearch: React.Dispatch<React.SetStateAction<boolean>>;
  searching: boolean;
  searchPicked: string[];
  importPicked: () => Promise<void>;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  runSearch: () => Promise<void>;
  searchResults: DeepseekSearchItemDto[];
  setSearchPicked: React.Dispatch<React.SetStateAction<string[]>>;
}

export function RadarSearchDialog({ model }: { model: RadarSearchDialogModel }) {
  const { setShowSearch, searching, searchPicked, importPicked, searchQuery, setSearchQuery, runSearch, searchResults, setSearchPicked } = model;
  return (
    <Modal
          title="DeepSeek 联网搜索"
          onClose={() => setShowSearch(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowSearch(false)}>
                关闭
              </Button>
              <Button variant="primary" disabled={searching || !searchPicked.length} onClick={() => void importPicked()}>
                导入所选（{searchPicked.length}）
              </Button>
            </>
          }
        >
          <div className="row">
            <input
              className="input"
              aria-label="联网搜索关键词" value={searchQuery}
              placeholder="如：餐饮门店 冬季引流 短视频"
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat && !searching) {
                  event.preventDefault();
                  void runSearch();
                }
              }}
            />
            <Button variant="secondary" disabled={searching} onClick={() => void runSearch()}>
              {searching ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <div className="radar-search-results">
            {searchResults.map((item) => {
              const checked = searchPicked.includes(item.url);
              return (
                <label key={item.url} className="radar-search-item">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSearchPicked((current) =>
                        checked
                          ? current.filter((url) => url !== item.url)
                          : [...current, item.url],
                      );
                    }}
                  />
                  <span>
                    <span className="text-sm">{item.title}</span>
                    <span className="text-xs muted" style={{ display: 'block' }}>
                      {item.siteName ?? ''} {item.date ?? ''} · {item.snippet}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </Modal>
  );
}
