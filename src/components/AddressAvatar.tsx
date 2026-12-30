import { CatalogImage } from '@/features/profile-images/CatalogImage';
import * as jdenticon from 'jdenticon';
import { imageUrl } from '@/features/profile-images/api';
import { useProfileImages } from '@/features/profile-images/useProfileImages';
import React, { useMemo } from 'react';
import { trustedHtml } from '../utils/trustedTypes';

interface AddressAvatarProps {
  address: string;
  size?: number | string;
  className?: string;
  style?: React.CSSProperties;
  borderRadius?: string;
}

export const JDENTICON_CONFIG = {
  lightness: {
    color: [0.4, 1.0],
    grayscale: [0.5, 1.0],
  },
  saturation: {
    color: 1.0,
    grayscale: 1.0,
  },
  backColor: '#12121bff',
};

const AddressAvatar = ({
  address,
  size = 24,
  className = '',
  borderRadius = '50%',
  style = {},
}: AddressAvatarProps) => {
  const images = useProfileImages(address);
  const url = imageUrl(typeof size === 'number' && size <= 128 ? (images.data?.avatar_preview_ref || images.data?.avatar_thumbnail_url) : (images.data?.avatar_ref || images.data?.avatarurl));
  // Generate the avatar SVG deterministically from the address with jdenticon.
  const avatarSvg = useMemo(() => {
    if (!address) {
      return null;
    }

    try {
      const avatarSize = typeof size === 'number' ? size : 128;
      return jdenticon.toSvg(address, avatarSize * 0.95, JDENTICON_CONFIG);
    } catch {
      return null;
    }
  }, [address, size]);

  // Fallback to initials if avatar generation fails
  const fallbackContent = useMemo(() => {
    // Handle undefined/null address
    if (!address) {
      return {
        initials: '??',
        backgroundColor: 'hsl(0deg, 0%, 50%)',
        fontSize: '12px',
      };
    }

    const initials = address.slice(0, 2).toUpperCase();
    const backgroundColor = `hsl(${address.charCodeAt(0) * 137.508}deg, 70%, 50%)`;

    // Calculate font size based on actual rendered size
    let fontSize = '12px';
    if (typeof size === 'number') {
      fontSize = `${size * 0.4}px`;
    } else if (typeof size === 'string' && size.includes('%')) {
      fontSize = '0.4em';
    } else if (typeof size === 'string' && size.includes('px')) {
      const pxValue = parseInt(size.replace('px', ''), 10);
      fontSize = `${pxValue * 0.4}px`;
    }

    return { initials, backgroundColor, fontSize };
  }, [address, size]);

  const radiusClass = 'rounded-full';

  return (
    <div
      className={`${radiusClass} overflow-hidden flex items-center justify-center bg-white/5 border border-white/15 backdrop-blur-sm flex-shrink-0 ${className}`}
      style={{
        width: typeof size === 'string' ? size : `${size}px`,
        height: typeof size === 'string' ? size : `${size}px`,
        borderRadius,
        ...style,
      }}
    >
      <CatalogImage
        nsfw={images.data?.avatar_nsfw}
        src={url || ''}
        alt=""
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover"
        fallback={(
          <span className="contents">
            {avatarSvg ? (
              <span
                className="custom-address w-full h-full object-cover"
          // eslint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{ __html: trustedHtml(avatarSvg) }}
              />
            ) : (
              <div
                className="w-full h-full flex items-center justify-center"
                style={{
                  backgroundColor: fallbackContent.backgroundColor,
                }}
              >
                <span
                  className="text-white font-semibold"
                  style={{ fontSize: fallbackContent.fontSize }}
                >
                  {fallbackContent.initials}
                </span>
              </div>
            )}
          </span>
      )}
      />
    </div>
  );
};

export default AddressAvatar;
