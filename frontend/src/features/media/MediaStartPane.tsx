import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';

interface MediaStartPaneModel {
  setImportOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function MediaStartPane({ model }: { model: MediaStartPaneModel }) {
  const { setImportOpen } = model;
  return (
    <div className="cc-start">
              <div className="cc-start-art" aria-hidden="true">
                <div>
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <span>
                  <Icon name="scissors" size={32} />
                </span>
                <div className="cc-start-track">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              <h2>从一段素材开始</h2>
              <p>先导入视频或音频。将声音转成文字，勾掉不需要的句子，再对照原片试播。</p>
              <Button variant="primary" onClick={() => setImportOpen(true)}>
                <Icon name="plus" size={15} />
                导入第一个素材
              </Button>
              <small>原文件不变 · 媒体复制到当前项目 · 单个文件不超过 2 GB</small>
            </div>
  );
}
