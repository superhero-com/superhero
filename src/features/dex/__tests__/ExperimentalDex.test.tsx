import { fireEvent, render, screen } from '@testing-library/react';
import { Provider, useAtomValue } from 'jotai';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import ContentSettingsDialog from '@/components/layout/app-header/ContentSettingsDialog';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { changeLanguage } from '@/i18n';
import ExperimentalDex from '../ExperimentalDex';

const Gated = () => {
  const editing = useAtomValue(contentSettingsOpenAtom);
  return (
    <>
      <ExperimentalDex><div>Swap form</div></ExperimentalDex>
      {editing && <ContentSettingsDialog />}
    </>
  );
};

const mount = (url: string) => render(
  <Provider>
    <MemoryRouter initialEntries={[url]}><HelmetProvider><Gated /></HelmetProvider></MemoryRouter>
  </Provider>,
);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const toggle = () => screen.getByRole('switch', { name: 'Experimental Swap' });

describe('experimental exchange access', () => {
  beforeEach(async () => {
    localStorage.clear();
    await changeLanguage('en');
  });

  it('keeps the exchange locked until the opt-in is saved, then remembers it', () => {
    const view = mount('/defi/swap?from=AE');
    expect(screen.queryByText('Swap form')).toBeNull();
    expect(screen.getByRole('link', { name: 'Visit #MUSIC' }))
      .toHaveAttribute('href', '/trends/tokens/MUSIC');
    click('Open advanced settings');
    expect(toggle().closest('details')).toHaveAttribute('open');
    expect(toggle()).not.toBeChecked();
    fireEvent.click(toggle());
    click('Close');
    expect(screen.queryByText('Swap form')).toBeNull();
    click('Open advanced settings');
    expect(toggle()).not.toBeChecked();
    fireEvent.click(toggle());
    click('Save changes');
    expect(screen.getByText('Swap form')).toBeInTheDocument();
    view.unmount();
    mount('/defi/wrap');
    expect(screen.getByText('Swap form')).toBeInTheDocument();
  });

  it('does not enable trading based on a link or a truthy string', () => {
    localStorage.setItem('superhero.experimental-dex.v1', JSON.stringify('true'));
    mount('/pool?experimental=true');
    expect(screen.queryByText('Swap form')).toBeNull();
    expect(screen.getByText('Swap is off')).toBeInTheDocument();
  });
});
