import { useCallback, useState } from 'react';
import type { Dispatch,SetStateAction } from 'react';
import type { PublishVideoInventoryDto, PublishVideoPrepareDto } from '../../shared/types';
import type { ToastApi } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

export function usePublicationVideo(activeProjectId: string | null, setBusy: Dispatch<SetStateAction<string | null>>, toast: ToastApi) {
  const [videoInventory, setVideoInventory] = useState<PublishVideoInventoryDto | null>(null);
  const [publishVideo, setPublishVideo] = useState<PublishVideoPrepareDto | null>(null);
  const [videoCovers, setVideoCovers] = useState<{ vertical: string; horizontal: string }>({ vertical: '', horizontal: '' });

  const prepareVideo = useCallback(async () => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('prepare-video');
    setVideoInventory(null);
    setPublishVideo(null);
    setVideoCovers({ vertical: '', horizontal: '' });
    try {
      const prepared = await unwrap(window.mediadesk.publish.prepareVideo(activeProjectId));
      if (prepared === null) {
        return;
      }
      if ('videos' in prepared) {
        if (prepared.projectId !== activeProjectId) throw new Error('视频清单与当前项目不一致。');
        setVideoInventory(prepared);
        return;
      }
      setPublishVideo(prepared);
      const [vertical, horizontal] = await Promise.all([
        window.mediadesk.media.readImage(prepared.covers.vertical.id),
        window.mediadesk.media.readImage(prepared.covers.horizontal.id),
      ]);
      setVideoCovers({
        vertical: vertical.ok ? vertical.data.dataUrl : '',
        horizontal: horizontal.ok ? horizontal.data.dataUrl : '',
      });
      for (const warning of prepared.warnings) {
        toast.notify(warning, 'error');
      }
      toast.notify('已完成 ffprobe 预检并抽取首帧双封面。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }, [activeProjectId, setBusy, toast]);

  return {videoInventory,publishVideo,videoCovers,prepareVideo};
}
