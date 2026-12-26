import { useShortAsset } from './use-short-asset';

export const ShortPoster = ({ video }: { video: { id: string; nsfw?: boolean } }) => {
  const src = useShortAsset(video.id, 'poster.jpg', video.nsfw);
  return src ? <img src={src} alt="" loading="lazy" /> : null;
};
