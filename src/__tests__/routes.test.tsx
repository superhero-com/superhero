import { render, screen } from '@testing-library/react';
import {
  matchRoutes, MemoryRouter, Route, Routes, useLocation,
} from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { routes } from '@/routes';

/** Old addresses are still in shared posts, notifications and search results. */
const routeFor = (address: string) => matchRoutes(routes, address)!.at(-1)!.route;
const hasPage = (address: string) => routeFor(address).path !== '*';

const Address = () => {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
};
/** Where the app sends someone who opens `address`. */
function redirectOf(address: string) {
  const { path, element } = routeFor(address);
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path={path} element={element} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  );
  return screen.getByRole('status').textContent!;
}

describe('old links', () => {
  it.each([
    ['/trending', '/trends/tokens'],
    ['/trending/tokens', '/trends/tokens'],
    ['/trending/tokens/BITCOIN', '/trends/tokens/BITCOIN'],
    ['/trending/tokens/%E8%B4%A2%E6%BA%90', '/trends/tokens/%E8%B4%A2%E6%BA%90'],
    ['/trending/visx', '/trends/visx'],
    ['/trending/invite', '/trends/invite'],
    ['/trending/create', '/trends/create'],
    ['/trending/leaderboard', '/trends/leaderboard'],
    ['/leaderboard', '/trends/tokens?view=leaderboard'],
    ['/leaderboard?by=received', '/trends/tokens?by=received&view=leaderboard'],
    ['/trends/leaderboard', '/trends/tokens?view=leaderboard&by=traders'],
    ['/trending/daos', '/trends/daos'],
    ['/trending/dao/ct_sale', '/trends/dao/ct_sale'],
    ['/trending/dao/ct_sale/vote/7/ct_vote', '/trends/dao/ct_sale/vote/7/ct_vote'],
    ['/trending/accounts', '/trends/accounts'],
    ['/trending/accounts/ak_someone', '/trends/accounts/ak_someone'],
    ['/trends', '/trends/tokens'],
    ['/user/ak_someone', '/users/ak_someone'],
    ['/user/someone.chain', '/users/someone.chain'],
    ['/post/a-post/comment/42', '/post/42'],
    ['/swap', '/defi/swap'],
    ['/defi', '/defi/swap'],
    ['/defi/bridge', '/defi/swap'],
    ['/defi/buy-ae-with-eth', '/defi/swap'],
    ['/buy-ae', '/get-ae'],
  ])('%s opens %s', (old, current) => {
    expect(redirectOf(old)).toBe(current);
    expect(hasPage(current)).toBe(true);
  });

  it.each(['/pool', '/pool/add-tokens', '/explore', '/explore/tokens/ct_token', '/explore/pools/ct_pool'])(
    '%s still has a page of its own',
    (address) => expect(hasPage(address)).toBe(true),
  );

  it('shows the not-found page for anything else', () => {
    expect(hasPage('/no/such/page')).toBe(false);
  });
});
