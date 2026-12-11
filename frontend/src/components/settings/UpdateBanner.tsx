import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { UpdateStatusDto } from '../../shared/types';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function UpdateBanner(): ReactNode {
  const toast = useToast();
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusDto | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
void (async () => {
  try {
    setUpdateStatus(await unwrap(window.mediadesk.settings.updateStatus()));
  } catch {
    setUpdateStatus(null);
  }
})();
  }, []);

  const checkForUpdate = async (): Promise<void> => {
setCheckingUpdate(true);
try {
  const status = await unwrap(window.mediadesk.settings.checkUpdate());
  setUpdateStatus(status);
  toast.notify(
    status.available
      ? `发现新版本 ${status.latestVersion ?? ''}（当前 ${status.currentVersion}）。`
      : `当前已是最新版本（${status.currentVersion}）。`,
    status.available ? 'info' : 'success',
  );
} catch (error) {
  toast.notify(errorMessage(error), 'error');
} finally {
  setCheckingUpdate(false);
}
  };

  return (
    <>
      {updateStatus?.available ? (
        <section className="card" data-testid="update-available-banner">
          <div className="card-body row" style={{ justifyContent: 'space-between' }}>
            <span className="text-sm">
              发现新版本 <strong>{updateStatus.latestVersion}</strong>（当前{' '}
              {updateStatus.currentVersion}）。重新运行安装包内的 install.sh 即可更新（二进制覆盖，
              数据不动）。
            </span>
            <span className="row">
              {updateStatus.releaseUrl ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => window.open(updateStatus.releaseUrl ?? '', '_blank')}
                >
                  打开发布页
                </Button>
              ) : null}
              <Button variant="primary" size="sm" onClick={() => void checkForUpdate()}>
                再次检查
              </Button>
            </span>
          </div>
        </section>
      ) : (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <span className="text-xs muted">
            当前版本 {updateStatus?.currentVersion ?? '—'}
            {updateStatus?.checkedAt ? ` · 上次检查 ${updateStatus.checkedAt.slice(0, 10)}` : ''}
          </span>
          <Button variant="ghost" size="sm" disabled={checkingUpdate} onClick={() => void checkForUpdate()}>
            {checkingUpdate ? '检查中…' : '检查更新'}
          </Button>
        </div>
      )}
    </>
  );
}
