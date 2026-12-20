import { Button } from '../../components/ui/Button';
import { ShootingSheet } from './ShootingSheet';
import { Modal } from '../../components/ui/Modal';
import type { PrepDocsView } from './manuscriptModels';

interface ShootingPreparationDialogModel {
  projectId: string;
  script: string;
  closePrep: () => void;
  prepBusy: boolean;
  currentPrep: boolean | undefined;
  prepDocs: PrepDocsView | null;
  openPrep: (rehearse?: boolean) => Promise<void>;
  runPrepDocs: () => Promise<void>;
  ShotListTable: ({ markdown }: { markdown: string }) => React.ReactNode;
  prepTab: 'teleprompter' | 'shotList';
  setPrepTab: React.Dispatch<React.SetStateAction<'teleprompter' | 'shotList'>>;
}

export function ShootingPreparationDialog({ model }: { model: ShootingPreparationDialogModel }) {
  const {
    closePrep,
    prepBusy,
    currentPrep,
    prepDocs,
    openPrep,
    runPrepDocs,
    ShotListTable,
    prepTab,
    setPrepTab,
  } = model;
  return (
    <Modal
      title="提词稿与拍摄清单"
      testId="prep-modal"
      onClose={closePrep}
      footer={
        <>
          {prepDocs && (
            <Button
              variant="secondary"
              size="sm"
              disabled={prepBusy || !currentPrep || !prepDocs?.teleprompter.trim()}
              onClick={() => void openPrep(true)}
            >
              提词器预览
            </Button>
          )}
          <Button variant="secondary" size="sm" disabled={prepBusy} onClick={() => void runPrepDocs()}>
            {prepBusy ? '生成中…' : prepDocs === null ? '生成提词稿与清单' : '重新生成'}
          </Button>
          <Button variant="ghost" size="sm" onClick={closePrep}>
            关闭
          </Button>
        </>
      }
    >
      <ShootingSheet projectId={model.projectId} script={model.script} busy={prepBusy} />
      {prepDocs === null ? (
        <p className="muted">
          直接排练和导出使用已保存的主稿与项目笔记。点击「生成提词稿与清单」会将主稿发送给已配置的模型，结果另存到项目文件夹。
        </p>
      ) : !currentPrep ? (
        <>
          <p role="status">这份材料未匹配当前主稿，不能直接提词。请先保存主稿，再重新生成。</p>
          <details>
            <summary>查看旧稿与拍摄清单（仅供参考）</summary>
            <pre className="prep-pre">{prepDocs.teleprompter}</pre>
            <ShotListTable markdown={prepDocs.shotList} />
          </details>
        </>
      ) : (
        <>
          <div className="variant-tabs">
            <button
              type="button"
              aria-pressed={prepTab === 'teleprompter'}
              className={`chip${prepTab === 'teleprompter' ? ' is-on' : ''}`}
              onClick={() => setPrepTab('teleprompter')}
            >
              提词稿
            </button>
            <button
              type="button"
              aria-pressed={prepTab === 'shotList'}
              className={`chip${prepTab === 'shotList' ? ' is-on' : ''}`}
              onClick={() => setPrepTab('shotList')}
            >
              拍摄清单
            </button>
          </div>
          {prepTab === 'teleprompter' ? (
            <pre className="prep-pre">{prepDocs.teleprompter}</pre>
          ) : (
            <ShotListTable markdown={prepDocs.shotList} />
          )}
          <div className="text-xs muted">
            文件：{prepDocs.teleprompterPath} · {prepDocs.shotListPath}
          </div>
        </>
      )}
    </Modal>
  );
}
