import { useQuery } from '@tanstack/react-query';
import { useViewerAccess } from './useViewerAccess';
import { ImageConfig, imageRequest, readProfileImages } from './api';

export function useImageConfig() {
  return useQuery({
    queryKey: ['profile-images-config'], queryFn: ({ signal }) => imageRequest<ImageConfig>('/config', undefined, undefined, signal), staleTime: 60000, retry: false, retryOnMount: false,
  });
}
export function useProfileImages(address?: string) {
  const config = useImageConfig();
  const { session } = useViewerAccess();
  return useQuery({
    queryKey: ['profile-images', address, session?.expiresAt ?? null],
    queryFn: () => readProfileImages(address!, session?.token),
    gcTime: session ? 0 : undefined,
    enabled: !!config.data?.enabled && !!address?.startsWith('ak_'),
    staleTime: 15000,
    refetchInterval: 60000,
    retry: false,
  });
}
