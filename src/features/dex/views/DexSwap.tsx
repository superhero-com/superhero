import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { Head } from '../../../seo/Head';
import { DexTokenDto, PairDto } from '../../../api/generated';
import SwapForm from '../../../components/dex/core/SwapForm';
import RecentActivity from '../../../components/dex/supporting/RecentActivity';
import { PoolCandlestickChart } from '../components/charts/PoolCandlestickChart';
import { ExchangeGuide, ExchangeIntro } from '../ExchangeIntro';

const DexSwap = () => {
  const { t } = useTranslation();
  const [selectedPair, setSelectedPair] = useState<PairDto | null>(null);
  const [fromToken, setFromToken] = useState<DexTokenDto | null>(null);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="exchange">
      <Head
        title={t('common.views.dexSwap.pageTitle')}
        description={t('common.views.dexSwap.pageDescription')}
        canonicalPath="/defi/swap"
      />
      <ExchangeIntro />
      <div className="exchange-grid">
        <SwapForm onPairSelected={setSelectedPair} onFromTokenSelected={setFromToken} />
        <ExchangeGuide />
      </div>
      <details className="exchange-history" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>
          {t(selectedPair?.address ? 'dex.lab.markets' : 'dex.lab.history')}
          <ChevronDown size={18} aria-hidden />
        </summary>
        {expanded && (
          <>
            {!!selectedPair?.address && (
              <PoolCandlestickChart
                pairAddress={selectedPair.address}
                fromTokenAddress={fromToken?.address}
                height={208}
              />
            )}
            <RecentActivity />
          </>
        )}
      </details>
    </div>
  );
};

export default DexSwap;
