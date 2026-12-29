import { MemoryRouter } from 'react-router-dom';
import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import {
  describe, expect, it, vi,
} from 'vitest';
import QrCode from '@/components/QrCode';
import ProfileIdentity from '../ProfileIdentity';

vi.mock('@/utils/address', () => ({ copyToClipboard: vi.fn(async () => true) }));

const ADDR = 'ak_2XfPqR7nL9vK4mB1sT6wY8dH3jN5cZ0gQxEeUuIiOoPp8K7Qr';

function renderIdentity(overrides: Partial<Parameters<typeof ProfileIdentity>[0]> = {}) {
  return render(
    <ProfileIdentity
      address={ADDR}
      displayName="Ariadne"
      handle="ariadne.chain"
      isVerified={false}
      bio="Building bonding-curve tooling on aeternity."
      site={null}
      ownProfile={false}
      {...overrides}
    />,
  );
}

describe('ProfileIdentity', () => {
  it.each([
    ['ariadne.chain', 'profile-display-name'],
    ['Ariadne', 'profile-handle'],
  ])('places the action after the chain name for %s and keeps the address separate', (displayName, nameId) => {
    renderIdentity({ displayName, isVerified: true, nameAction: <button type="button">Follow</button> });
    const action = screen.getByRole('button', { name: 'Follow' });
    expect(screen.getByTestId(nameId).nextElementSibling).toBe(action);
    expect(action.closest('a, h1, h3')).toBeNull();
    expect(screen.getByTestId('profile-address-chip')).toHaveTextContent(ADDR);
  });

  it('links the Shorts heading without squeezing the separate full address', () => {
    render(
      <MemoryRouter>
        <ProfileIdentity address={ADDR} displayName="Ariadne" ownProfile={false} isVerified={false} nameHref={`/users/${ADDR}`} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Ariadne' })).toHaveAttribute('href', `/users/${ADDR}`);
    expect(screen.getByTestId('profile-address-chip')).toHaveTextContent(ADDR);
  });
  it('paints the display name in the standard text colour, not neon teal (D1)', () => {
    renderIdentity();
    const name = screen.getByTestId('profile-display-name');
    expect(name.className).toContain('text-[var(--standard-font-color)]');
    expect(name.className).not.toContain('text-[var(--neon-teal)]');
    expect(name).toHaveTextContent('Ariadne');
  });

  it('renders the address as a copy chip, not body text (D2)', () => {
    renderIdentity();
    expect(screen.getByTestId('profile-address-chip')).toBeInTheDocument();
  });

  it.each([true, false])('opens the address QR for the displayed profile (own = %s)', async (ownProfile) => {
    renderIdentity({ poster: true, ownProfile });
    expect(screen.queryByTestId('qr-code')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show address QR code' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Wallet address' }));
    const qr = await dialog.findByRole('img', { name: 'Wallet address' });
    const expected = render(<QrCode value={ADDR} />);
    expect(qr.querySelector('path')?.getAttribute('d'))
      .toEqual(expected.container.querySelector('path')?.getAttribute('d'));
    expect(dialog.getByRole('button', { name: 'Copy address' })).toHaveTextContent(ADDR);
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps an address-only poster compact and the full copyable address visible', () => {
    renderIdentity({ displayName: ADDR, poster: true, handle: null });
    const heading = screen.getByRole('heading', { name: ADDR });
    expect(heading.textContent).toContain('…');
    expect(screen.getByTestId('profile-address-chip')).toHaveTextContent(ADDR);
  });
  it('shows the complete fallback address as a heading with a separate copy badge below', () => {
    renderIdentity({ displayName: ADDR, handle: null });
    const heading = screen.getByRole('heading', { level: 1 });
    const badge = screen.getByTestId('profile-address-chip');
    expect(heading).toHaveTextContent(ADDR);
    expect(badge).toHaveTextContent(ADDR);
    expect(heading).not.toContainElement(badge);
  });

  it('shows the teal handle only when it differs from the display name', () => {
    renderIdentity();
    const handle = screen.getByTestId('profile-handle');
    expect(handle).toHaveTextContent('ariadne.chain');
    expect(handle.className).toContain('text-[var(--neon-teal)]');
  });

  it('suppresses the handle when it is already the display name', () => {
    renderIdentity({ displayName: 'ariadne.chain', handle: 'ariadne.chain' });
    expect(screen.queryByTestId('profile-handle')).toBeNull();
  });

  it('renders the website chip with a safe rel and the scheme stripped', () => {
    renderIdentity({ site: 'https://ariadne.dev/' });
    const chip = screen.getByTestId('profile-website-chip');
    expect(chip).toHaveTextContent('ariadne.dev');
    expect(chip).toHaveAttribute('rel', 'nofollow noopener noreferrer');
    expect(chip).toHaveAttribute('href', 'https://ariadne.dev/');
  });

  it('prompts to add a bio on your own empty profile, and renders nothing on someone else’s', () => {
    const own = renderIdentity({ bio: '', ownProfile: true });
    expect(own.getByTestId('profile-bio-empty')).toBeInTheDocument();
    own.unmount();

    renderIdentity({ bio: '', ownProfile: false });
    expect(screen.queryByTestId('profile-bio-empty')).toBeNull();
    expect(screen.queryByTestId('profile-bio')).toBeNull();
  });
});
