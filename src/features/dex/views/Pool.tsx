import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, ChevronDown, ChartPie, Layers, Wallet,
} from 'lucide-react';
import { MarketIntro } from '../MarketIntro';
import { PoolGuide } from '../PoolGuide';
import RecentActivity from '../../../components/dex/supporting/RecentActivity';
import { useAccount } from '../../../hooks';
import { AddLiquidityForm, RemoveLiquidityForm } from '../components';
import { PoolProvider, usePool } from '../context/PoolProvider';
import { useLiquidityPositions } from '../hooks';
import LiquidityPositionsPanel from '../components/LiquidityPositionsPanel';

const PoolContent = () => {
  const { t } = useTranslation('dex');
  const { activeAccount } = useAccount();
  const {
    positions, loading, error, refreshPositions,
  } = useLiquidityPositions();
  const {
    selectPositionForAdd, selectPositionForRemove, selectedPosition, clearSelection, currentAction,
  } = usePool();

  const handleFormSelect = () => {
    // Focus on the forms section
    const formsSection = document.getElementById('liquidity-forms-section');
    if (formsSection) {
      formsSection.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  };

  return (
    <div className="exchange liquidity-page">
      <MarketIntro page="manage" />
      <div className="exchange-grid">
        <div className="pool-workbench">
          <nav className="pool-shortcuts" aria-label={t('poolsGuide.manage')}>
            <a href="#my-liquidity">
              <Layers size={16} aria-hidden />
              {t('poolsGuide.mine')}
            </a>
            <Link to="/defi/portfolio">
              <ChartPie size={16} aria-hidden />
              {t('discovery:portfolio')}
            </Link>
            <Link to="/defi/pool/add-tokens">
              <Wallet size={16} aria-hidden />
              {t('poolsGuide.wallet')}
            </Link>
            <a href="#pool-practice">
              {t('poolsGuide.practice')}
              <ArrowRight size={16} aria-hidden />
            </a>
          </nav>
          <div id="liquidity-forms-section">
            {currentAction === 'remove' ? (
              <RemoveLiquidityForm key={selectedPosition?.pair.address} />
            ) : <AddLiquidityForm />}
          </div>
          <div id="my-liquidity" tabIndex={-1}>
            <LiquidityPositionsPanel
              key={activeAccount || 'disconnected'}
              connected={!!activeAccount}
              positions={positions}
              loading={loading}
              error={error}
              selectedPair={selectedPosition?.pair.address}
              onRefresh={() => { refreshPositions(); }}
              onAdd={(position) => {
                if (position) selectPositionForAdd(position); else clearSelection();
                handleFormSelect();
              }}
              onRemove={(position) => {
                selectPositionForRemove(position);
                handleFormSelect();
              }}
            />
          </div>
        </div>
        <PoolGuide />
      </div>
      <details className="exchange-history">
        <summary>
          {t('lab.history')}
          <ChevronDown size={18} aria-hidden />
        </summary>
        <RecentActivity />
      </details>
    </div>
  );
};

const Pool = () => (
  <PoolProvider>
    <PoolContent />
  </PoolProvider>
);

export default Pool;
