import { lazy, Suspense } from 'react';

const RightRail = lazy(() => import('./RightRail'));

// The feed can render independently while the desktop-only panels load.
const DeferredRightRail = () => (
  <Suspense fallback={null}>
    <RightRail />
  </Suspense>
);

export default DeferredRightRail;
