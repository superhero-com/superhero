import { ChartNoAxesCombined, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { Decimal } from '@/libs/decimal';
import { formatFractionalPrice } from '@/utils/common';
import { tokenPrice } from '../TokenRanking/ranking';

interface Props {
  token: TokenDto;
  onChart: () => void;
  onOrder: (buy: boolean) => void;
  onHistory: () => void;
  onInfo: () => void;
}

export const CommunityQuote = ({
  token, onChart, onOrder, onHistory, onInfo,
}: Props) => {
  const { t } = useTranslation('trending');
  const { t: common } = useTranslation('common');
  const price = tokenPrice(token);
  const tag = token.symbol || token.name;
  return (
    <section className="community-quote">
      <header>
        <h2>{common('community.token', { tag })}</h2>
        <button type="button" onClick={onChart} aria-label={t('chart.title')} className="community-link">
          <ChartNoAxesCombined size={17} aria-hidden="true" />
          {common('community.chart')}
        </button>
      </header>
      <strong dir="ltr" title={price?.toFixed()}>
        {price ? formatFractionalPrice(Decimal.from(price.toFixed())).number : '—'}
        {price && <small> AE</small>}
      </strong>
      <div className="community-orders">
        <button type="button" onClick={() => onOrder(true)}>{t('tradeTab.buy')}</button>
        <button type="button" onClick={() => onOrder(false)}>{t('tradeTab.sell')}</button>
      </div>
      <footer>
        <button type="button" onClick={onHistory}>
          {t('tokenSale.tabTransactions')}
          {' '}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={onInfo}>
          {common('community.info')}
          {' '}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </footer>
    </section>
  );
};
