import { lazy, Suspense, type ComponentProps } from 'react';
import './accounts.css';

// The chat modules stay out of the page until an account menu opens.
const AccountList = lazy(() => import('./AccountList'));

export const MenuAccounts = (props: ComponentProps<typeof AccountList>) => (
  <Suspense fallback={null}>
    <AccountList {...props} />
  </Suspense>
);
