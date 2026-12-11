import type { ReactNode } from 'react';
import { useState } from 'react';
import type { MaitianExportResultDto } from '../../shared/types';
import { useApp } from '../../state/AppContext';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function MaitianExportPanel(): ReactNode {
  const { activeProjectId } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [maitianExport, setMaitianExport] = useState<MaitianExportResultDto | null>(null);

  const exportMaitian = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('maitian');
    try {
      const result = await unwrap(
        window.mediadesk.publish.exportMaitian({ projectId: activeProjectId }),
      );
      setMaitianExport(result);
      toast.notify(
        `麦田包已导出到 ${result.dirRelPath}（${result.files.length} 个文件${
          result.warnings.length > 0 ? `，${result.warnings.length} 条提醒` : ''
        }）。`,
        result.warnings.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const fixFaststart = async (): Promise<void> => {
    if (activeProjectId === null || maitianExport?.videoPath == null) {
      return;
    }
    setBusy('faststart');
    try {
      const result = await unwrap(
        window.mediadesk.publish.fixFaststart({
          projectId: activeProjectId,
          relPath: maitianExport.videoPath,
        }),
      );
      toast.notify(`已生成快启修复版：${result.outputRelPath}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
              <div style={{ marginTop: 16 }}>
                <label className="field-label">麦田兼容包（publish.json v1）</label>
                <div className="field-hint" style={{ marginBottom: 8 }}>
                  导出成片、封面、字幕、六平台文案与 publish.json 到 exports/ 下的时间戳目录；视频会做
                  faststart（moov 前置）检查。
                </div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <Button
                    variant="secondary"
                    size="sm"
                    data-testid="publish-maitian-export"
                    disabled={busy === 'maitian'}
                    onClick={() => void exportMaitian()}
                  >
                    {busy === 'maitian' ? '导出中…' : '导出麦田包'}
                  </Button>
                  {maitianExport?.videoPath != null && maitianExport.faststart !== null && !maitianExport.faststart.isFaststart ? (
                    <Button variant="secondary" size="sm" disabled={busy === 'faststart'} onClick={() => void fixFaststart()}>
                      {busy === 'faststart' ? '修复中…' : '一键修复快启'}
                    </Button>
                  ) : null}
                </div>
                {maitianExport === null ? (
                  <div className="text-xs muted">还没有导出麦田包。</div>
                ) : (
                  <div className="text-xs muted">
                    {maitianExport.dirRelPath} · 文件：{maitianExport.files.join('、')}
                    {maitianExport.warnings.map((warning) => (
                      <div key={warning}>提醒：{warning}</div>
                    ))}
                  </div>
                )}
              </div>
    </>
  );
}
