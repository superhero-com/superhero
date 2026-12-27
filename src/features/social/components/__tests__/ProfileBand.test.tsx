import { fireEvent, render } from '@testing-library/react';
import {
  describe, expect, it, vi,
} from 'vitest';
import ProfileBand, { addressGradient, profileScene } from '../ProfileBand';

const images = vi.hoisted(() => ({ coverurl: '' }));
vi.mock('@/features/profile-images/api', () => ({ imageUrl: (url: string) => url }));
vi.mock('@/features/profile-images/useProfileImages', () => ({
  useProfileImages: () => ({ data: images }),
}));

const A = 'ak_alice0000000000000000000000000000000000000000000000';
const B = 'ak_bob00000000000000000000000000000000000000000000000';

describe('addressGradient', () => {
  it('is deterministic for a given address', () => {
    expect(addressGradient(A)).toBe(addressGradient(A));
  });

  it('differs between addresses', () => {
    expect(addressGradient(A)).not.toBe(addressGradient(B));
  });

  it('is a linear-gradient with no NaN', () => {
    const g = addressGradient(A);
    expect(g.startsWith('linear-gradient(')).toBe(true);
    expect(g.includes('NaN')).toBe(false);
  });
});

describe('ProfileBand', () => {
  it('picks a stable scene per address and restores it if a custom cover fails', () => {
    images.coverurl = 'https://images.example/custom.webp';
    const { container, getByTestId } = render(<ProfileBand address={A} />);
    expect(container.querySelector('img')).toHaveAttribute('src', images.coverurl);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(getByTestId('profile-band')).toHaveAttribute('data-scene', profileScene(A));
    expect(new Set(['1', '2', '3'].map((n) => profileScene(A + n))).size).toBe(3);
    images.coverurl = '';
  });

  it('renders a band carrying the derived gradient', () => {
    const { getByTestId } = render(<ProfileBand address={A} className="h-[86px]" />);
    const band = getByTestId('profile-band');
    expect(band.getAttribute('style')).toContain('linear-gradient');
    expect(band.className).toContain('h-[86px]');
  });
});
