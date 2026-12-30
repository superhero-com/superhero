import { useViewerAccess } from '../profile-images/useViewerAccess';
import { shortsMediaUrl } from './shorts-media';

export function useShortAsset(id: string, file: 'poster.jpg' | 'captions.vtt', flagged = false, enabled = true) {
  const { showNsfw } = useViewerAccess();
  return enabled && (!flagged || showNsfw) ? shortsMediaUrl(id, file) : undefined;
}
