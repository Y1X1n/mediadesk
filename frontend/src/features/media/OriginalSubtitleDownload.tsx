import { useEffect, useState } from 'react';
import type { OriginalSrt } from './mediaContracts';

export function OriginalDownload({ result }: { result: OriginalSrt }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const local = URL.createObjectURL(
      new Blob([result.content], { type: 'application/x-subrip;charset=utf-8' }),
    );
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [result]);
  return (
    <div className="cc-notice" role="status">
      已生成原始字幕：{result.relPath}
      {url && (
        <a className="btn btn-secondary btn-sm" download={result.fileName} href={url}>
          下载原始 SRT
        </a>
      )}
    </div>
  );
}
