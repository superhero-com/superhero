import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { ImageProcessingError } from '@/features/profile-images/direct-upload';
import { CoverField } from '../CoverField';
import type { CoverProgress } from '../cover-upload';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  exportCrop: vi.fn(),
}));

vi.mock('@/features/profile-images/crop', () => ({ exportImageCrop: mocks.exportCrop }));
vi.mock('../cover-upload', () => ({ uploadArticleImage: mocks.upload }));
vi.mock('react-easy-crop', async () => {
  const { useEffect } = await import('react');
  type CropperProps = { onCropAreaChange: (p: unknown, a: unknown) => void };
  const Cropper = ({ onCropAreaChange }: CropperProps) => {
    useEffect(() => {
      onCropAreaChange({}, {
        x: 0, y: 0, width: 1910, height: 1000,
      });
    }, [onCropAreaChange]);
    return <div data-testid="cropper" />;
  };
  return { default: Cropper };
});

const session = { authenticate: vi.fn(), current: { current: 'ak_writer' } };
const COVER = `ipfs:superhero:images:bafy${'c'.repeat(55)}`;

const file = (name: string, type: string, size = 2048) => {
  const value = new File(['x'], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
};
const pick = (value: File) => {
  fireEvent.change(screen.getByLabelText('Choose a cover image'), { target: { files: [value] } });
};

beforeEach(() => {
  changeLanguage('en');
  vi.clearAllMocks();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2400, height: 1600, close: vi.fn() })));
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:cover'), revokeObjectURL: vi.fn() }));
  mocks.exportCrop.mockResolvedValue(new Blob(['cropped'], { type: 'image/webp' }));
});
afterEach(() => vi.unstubAllGlobals());

describe('CoverField', () => {
  it('starts with an empty drop zone', () => {
    render(<CoverField session={session} value={null} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Add a cover/ })).toBeInTheDocument();
    expect(screen.getByText(/JPEG, PNG or WebP, up to 10 MB/)).toBeInTheDocument();
  });

  it('refuses a wrong file type before opening it', async () => {
    render(<CoverField session={session} value={null} onChange={vi.fn()} />);
    pick(file('notes.pdf', 'application/pdf'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This file type isn\'t supported.');
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('refuses an image over 10 MB and says how big it is', async () => {
    render(<CoverField session={session} value={null} onChange={vi.fn()} />);
    pick(file('huge.jpg', 'image/jpeg', 14.2 * 1024 * 1024));
    expect(await screen.findByRole('alert')).toHaveTextContent('This image is 14.2 MB. Choose one up to 10 MB.');
  });

  it('refuses an image too small for a cover', async () => {
    const small = { width: 400, height: 300, close: vi.fn() } as unknown as ImageBitmap;
    vi.mocked(createImageBitmap).mockResolvedValueOnce(small);
    render(<CoverField session={session} value={null} onChange={vi.fn()} />);
    pick(file('small.png', 'image/png'));
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 600 pixels wide');
  });

  it('crops, shows upload progress, then hands back the image reference', async () => {
    let report: (progress: CoverProgress) => void = () => {};
    let finish: (url: string) => void = () => {};
    mocks.upload.mockImplementation((_blob, options) => new Promise((resolve) => {
      report = options.onProgress; finish = resolve;
    }));
    const onChange = vi.fn();
    const onBusy = vi.fn();
    render(<CoverField session={session} value={null} onChange={onChange} onBusyChange={onBusy} />);
    pick(file('market.jpg', 'image/jpeg'));
    expect(await screen.findByRole('dialog', { name: 'Crop your cover' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use this cover' }));
    await waitFor(() => expect(mocks.upload).toHaveBeenCalled());
    expect(mocks.upload.mock.calls[0][1].authenticate).toBe(session.authenticate);
    expect(mocks.exportCrop).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ width: 1910 }),
      { width: 1910, height: 1000 },
    );
    act(() => report({ stage: 'uploading', percent: 45 }));
    expect(screen.getByRole('progressbar', { name: 'Cover upload' })).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText('Uploading cover, 45%')).toBeInTheDocument();
    expect(onBusy).toHaveBeenLastCalledWith(true);
    await act(async () => finish(COVER));
    expect(onChange).toHaveBeenCalledWith(COVER);
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it('says when the upload fails and keeps the drop zone', async () => {
    mocks.upload.mockRejectedValue(new Error('network'));
    const onChange = vi.fn();
    render(<CoverField session={session} value={null} onChange={onChange} />);
    pick(file('market.jpg', 'image/jpeg'));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this cover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The cover didn\'t upload.');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Add a cover/ })).toBeInTheDocument();
  });

  it('shows the content check message when the cover was withheld', async () => {
    mocks.upload.mockRejectedValue(new ImageProcessingError('Please choose another image.'));
    render(<CoverField session={session} value={null} onChange={vi.fn()} />);
    pick(file('market.jpg', 'image/jpeg'));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this cover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please choose another image.');
    expect(screen.queryByTestId('cover-preview')).toBeNull();
  });

  it('replaces or removes an uploaded cover', () => {
    const onChange = vi.fn();
    render(<CoverField session={session} value={COVER} onChange={onChange} />);
    expect(screen.getByRole('img', { name: 'Article cover' }).getAttribute('src')).toMatch(new RegExp(`/images/bafy${'c'.repeat(55)}/image\\.webp$`));
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
