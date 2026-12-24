import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import { ShortsGuidelines } from '../shorts-guidelines';
import { ShortsJourney } from '../shorts-journey';
import type { Short } from '../types';

const video = (overrides: Partial<Short> = {}) => ({
  id: 'a', title: 'My Short', status: 'draft', moderation: 'pending', publicationStatus: 'draft', guidelines: { status: 'reviewing' }, ...overrides,
} as Short);
describe('Publication and feed status', () => {
  it('offers publication for an approved draft', () => {
    const publish = vi.fn(); render(<MemoryRouter><ShortsJourney video={video({ moderation: 'approved', guidelines: { status: 'eligible' } })} busy={false} publish={publish} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' })); expect(publish).toHaveBeenCalledOnce();
    expect(screen.queryByText(/coverage|payment|top.up/i)).not.toBeInTheDocument();
  });
  it('does not offer a dead share link for restricted published content', () => {
    render(<MemoryRouter><ShortsJourney video={video({ publicationStatus: 'published', status: 'rejected', guidelines: { status: 'ineligible' } })} busy={false} publish={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: 'Watch & share' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your Short needs attention' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });
  it('offers one publication action during review, then shows its saved intent through approval', () => {
    const publish = vi.fn();
    const view = render(
      <MemoryRouter>
        <ShortsJourney video={video()} busy={false} publish={publish} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(publish).toHaveBeenCalledOnce();
    view.rerender(
      <MemoryRouter>
        <ShortsJourney video={video({ publicationPending: true })} busy={false} publish={publish} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Queued for publication' })).toBeVisible();
    expect(screen.getByText(/automatically after approval/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    view.rerender(<MemoryRouter><ShortsJourney video={video({ moderation: 'approved', guidelines: { status: 'eligible' }, publicationPending: true })} busy={false} publish={publish} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Publishing your Short' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(publish).toHaveBeenCalledOnce();
  });
  it('keeps an accepted request pending without offering duplicate publication and finishes on verified execution', () => {
    const approved = video({ moderation: 'approved', guidelines: { status: 'eligible' }, publicationPending: true });
    const view = render(
      <MemoryRouter>
        <ShortsJourney video={approved} busy={false} publish={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Publishing your Short' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    view.rerender(<MemoryRouter><ShortsJourney video={{ ...approved, publicationRequest: 'signed', publicationExecution: 'ok' }} busy={false} publish={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Publication confirmed' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Watch & share' })).not.toBeInTheDocument();
    view.rerender(<MemoryRouter><ShortsJourney video={{ ...approved, publicationStatus: 'published' }} busy={false} publish={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Watch & share' })).toHaveAttribute('href', '/shorts?short=a');
  });
  it('does not mistake a mined revert for success or an ongoing confirmation', () => {
    const reverted = video({
      moderation: 'approved', guidelines: { status: 'eligible' }, publicationRequest: 'signed', publicationExecution: 'revert', publicationPending: true,
    });
    render(
      <MemoryRouter>
        <ShortsJourney video={reverted} busy={false} publish={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Publication needs attention' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Watch & share' })).not.toBeInTheDocument();
  });
  it('does not offer publication or sharing after withdrawal', () => {
    render(<MemoryRouter><ShortsJourney video={video({ publicationStatus: 'withdrawn' })} busy={false} publish={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByRole('link', { name: 'Watch & share' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });
  it('hides inactive scans and demo checks', () => {
    const { rerender } = render(<ShortsGuidelines video={video({ guidelines: { status: 'unavailable' } })} />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    rerender(<ShortsGuidelines video={video({ guidelines: { status: 'eligible', approval: 'demo' } })} />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
