import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  act, cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { ApprovePost } from '../ApprovePost';
import en from '../locales/en.json';
import { ScheduleError, type SchedulingConfig } from '../schedule-api';
import { addItem, changeItem } from '../store';
import type { AutomaticPost, CalendarItem } from '../types';

const automatic = vi.hoisted(() => ({ prepare: vi.fn(), approve: vi.fn(), step: undefined }));
vi.mock('../useAutomatic', () => ({ useAutomatic: () => automatic }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: keyof typeof en, values: Record<string, string> = {}) => (
      // The dialog's own Close button takes its text from the shared file.
      (en[key] ?? key).replace(/{{(\w+)}}/g, (_match, name) => values[name])
    ),
    i18n: { language: 'en' },
  }),
}));

const offer = {
  quote: { amount: '19500000000000000', media: ['one'] }, fee: '16840000000000', twoSteps: false,
};
let item: CalendarItem;
const setState = (state: AutomaticPost['state']) => act(async () => {
  await changeItem(item.id, (current) => ({
    ...current,
    auto: {
      id: 'a', amount: '1', media: [], state,
    },
  }));
});
const open = () => render(
  <Dialog open>
    <DialogContent>
      <ApprovePost item={item} config={{} as SchedulingConfig} onClose={() => {}} />
    </DialogContent>
  </Dialog>,
);

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  automatic.prepare.mockReset().mockResolvedValue(offer);
  automatic.approve.mockReset().mockResolvedValue(undefined);
  item = await addItem('ak_one', {
    at: Date.now() + 3_600_000,
    content: { kind: 'post', text: 'Hello', mentions: [] },
    channels: { superhero: true, x: false },
  });
});
afterEach(cleanup);

it('shows the exact fee and the fee of the payment itself before asking', async () => {
  open();
  expect(await screen.findByText('0.0195 AE')).toBeTruthy();
  expect(screen.getByText('≈ 0.00001684 AE')).toBeTruthy();
  expect(screen.getByText(en.autoOnce)).toBeTruthy();
  expect(automatic.approve).not.toHaveBeenCalled();
});

it('says beforehand that an outside wallet asks twice', async () => {
  automatic.prepare.mockResolvedValue({ ...offer, twoSteps: true });
  open();
  expect(await screen.findByText(en.autoTwice)).toBeTruthy();
});

it('says "scheduled" only once the payment is confirmed', async () => {
  open();
  fireEvent.click(await screen.findByRole('button', { name: en.autoApprove }));
  await setState('approving');
  expect(await screen.findByText(en.autoPaying_approving)).toBeTruthy();
  await setState('awaiting_payment');
  expect(await screen.findByText(en.autoPaying_sent)).toBeTruthy();
  expect(screen.queryByText(en.autoDoneTitle)).toBeNull();
  await setState('scheduled');
  expect(await screen.findByText(en.autoDoneTitle)).toBeTruthy();
});

it('asks for a new fee after a problem, with the images it already uploaded', async () => {
  automatic.approve.mockRejectedValue(new ScheduleError('expired', 409));
  open();
  fireEvent.click(await screen.findByRole('button', { name: en.autoApprove }));
  expect((await screen.findByRole('alert')).textContent).toBe(en.autoError_expired);
  fireEvent.click(screen.getByRole('button', { name: en.retry }));
  await waitFor(() => expect(automatic.prepare).toHaveBeenCalledTimes(2));
  expect(automatic.prepare.mock.calls[1][2]).toEqual(['one']);
});

it.each([
  'inline wallet: cancelled', 'The operation rejected by user',
])('says in plain words that the user declined (%s)', async (message) => {
  automatic.approve.mockRejectedValue(new Error(message));
  open();
  fireEvent.click(await screen.findByRole('button', { name: en.autoApprove }));
  expect((await screen.findByRole('alert')).textContent).toBe(en.autoDeclined);
});

it('promises and denies no refund anywhere', () => {
  const texts = Object.entries(en).filter(([key]) => key.startsWith('auto') || key === 'failure_approval');
  expect(JSON.stringify(texts)).not.toMatch(/refund|money back|\bfree\b/i);
});
