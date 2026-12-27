import { useState } from 'react';
import { DiscoveryNav, Story } from '@/features/discovery/Story';
import '@/features/discovery/Ranks.css';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Head } from '../../../seo/Head';
import {
  LeaderboardFilters,
  LeaderboardCard,
  LeaderboardSkeleton,
  type LeaderboardDateRangeInputs,
} from '../components';
import {
  fetchLeaderboard,
  type LeaderboardMetric,
  type LeaderboardTimeframe,
  type PaginatedResponse,
  type LeaderboardItem,
} from '../api/leaderboard';
import {
  LEADERBOARD_TIMEFRAME_OPTIONS,
} from '../constants/leaderboard';

const DEFAULT_LEADERBOARD_PAGE_SIZE = 15;
const DATE_TIME_INPUT_LENGTH = 16;
const DATE_TIME_INPUT_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/;

const parseDateTimeInput = (value: string) => {
  if (!value) return null;

  const match = DATE_TIME_INPUT_PATTERN.exec(value);
  if (!match) return null;

  const [, dayValue, monthValue, yearValue, hourValue, minuteValue] = match;
  const day = Number(dayValue);
  const month = Number(monthValue);
  const year = Number(yearValue);
  const hour = Number(hourValue);
  const minute = Number(minuteValue);
  const date = new Date(
    year,
    month - 1,
    day,
    hour,
    minute,
    0,
    0,
  );

  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
  ) {
    return null;
  }

  return date;
};

const LeaderboardView = () => {
  const { t: copy } = useTranslation('discovery');
  const { t } = useTranslation('trending');
  const [timeframe, setTimeframe] = useState<LeaderboardTimeframe>('7d');
  const [metric, setMetric] = useState<LeaderboardMetric>('pnl');
  const [dateRange, setDateRange] = useState<LeaderboardDateRangeInputs>({
    startDate: '',
    endDate: '',
  });
  const [page, setPage] = useState(1);
  const leaderboardPageSize = DEFAULT_LEADERBOARD_PAGE_SIZE;
  const parsedStartDate = parseDateTimeInput(dateRange.startDate);
  const parsedEndDate = parseDateTimeInput(dateRange.endDate);
  const hasCustomDateInput = Boolean(dateRange.startDate || dateRange.endDate);
  const hasInvalidDateFormat = Boolean(
    (dateRange.startDate.length === DATE_TIME_INPUT_LENGTH && !parsedStartDate)
      || (dateRange.endDate.length === DATE_TIME_INPUT_LENGTH && !parsedEndDate),
  );
  const isCustomDateRangeComplete = Boolean(parsedStartDate && parsedEndDate);
  const isDateRangeInvalid = Boolean(
    hasInvalidDateFormat
      || (
        parsedStartDate
        && parsedEndDate
        && parsedStartDate.getTime() > parsedEndDate.getTime()
      ),
  );
  const customDateRange = isCustomDateRangeComplete && !isDateRangeInvalid
    ? {
      startDate: parsedStartDate!.toISOString(),
      endDate: parsedEndDate!.toISOString(),
    }
    : null;

  const showAllTime = timeframe === 'all' && !customDateRange;
  const metricHint = (key: string) => {
    if (showAllTime && key === 'pnl') return copy('pnlAllHint');
    if (showAllTime && key === 'roi') return copy('roiAllHint');
    return copy(`${key}Hint`);
  };

  const timeframeOption = LEADERBOARD_TIMEFRAME_OPTIONS.find(
    (option) => option.value === timeframe,
  );
  const timeframeLabel = customDateRange ? t('leaderboardCustomTimeframe') : timeframeOption?.label ?? '7D';
  const {
    data,
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useQuery<PaginatedResponse<LeaderboardItem>>({
    queryKey: [
      'leaderboard',
      timeframe,
      metric,
      page,
      leaderboardPageSize,
      customDateRange?.startDate,
      customDateRange?.endDate,
    ],
    queryFn: () => fetchLeaderboard({
      timeframe,
      metric,
      page,
      limit: leaderboardPageSize,
      sortDir: metric === 'mdd' ? 'ASC' : 'DESC',
      startDate: customDateRange?.startDate,
      endDate: customDateRange?.endDate,
    }),
    enabled: !isDateRangeInvalid,
    staleTime: 60 * 1000, // cache results per window/metric for 1 minute
    gcTime: 5 * 60 * 1000, // keep cached windows around for 5 minutes
  });

  const items = data?.items ?? [];
  const currentPage = data?.meta.currentPage ?? page;
  const totalPages = data?.meta.totalPages ?? 1;

  const handleTimeframeChange = (value: LeaderboardTimeframe) => {
    setTimeframe(value);
    setDateRange({ startDate: '', endDate: '' });
    setPage(1);
  };

  const handleMetricChange = (value: LeaderboardMetric) => {
    setMetric(value);
    setPage(1);
  };

  const handleDateRangeChange = (value: LeaderboardDateRangeInputs) => {
    setDateRange(value);
    setPage(1);
  };

  return (
    <div className="story-page rank-page">
      <Head
        title={t('leaderboardPageTitle')}
        description={t('explore:leaderboardDescription')}
        canonicalPath="/trends/leaderboard"
      />

      <DiscoveryNav />
      <Story section={copy('trends')} title={copy('leader')} intro={copy('leaderIntro')} art="rank" />
      <div className="flex flex-col gap-3 mb-6">
        <div>
          <div>
            <LeaderboardFilters
              timeframe={timeframe}
              metric={metric}
              dateRange={dateRange}
              onTimeframeChange={handleTimeframeChange}
              onMetricChange={handleMetricChange}
              onDateRangeChange={handleDateRangeChange}
            />
          </div>
        </div>

        {isDateRangeInvalid && (
          <div className="bg-amber-500/10 border border-amber-500/40 text-amber-100 text-sm rounded-2xl px-4 py-3">
            {hasInvalidDateFormat
              ? t('leaderboardInvalidDateFormat')
              : t('leaderboardStartBeforeEnd')}
          </div>
        )}

        {hasCustomDateInput && !isCustomDateRangeComplete && !isDateRangeInvalid && (
          <div className="bg-white/[0.03] border border-white/10 text-white/60 text-sm rounded-2xl px-4 py-3">
            {t('leaderboardEnterBothDates')}
          </div>
        )}

        <div className="rank-guide">
          <p>
            <strong>{copy(metric)}</strong>
            {' '}
            {metricHint(metric)}
          </p>
          <details>
            <summary>{copy('howRank')}</summary>
            {(['pnl', 'roi', 'aum', 'mdd']).filter((key) => key !== metric).map((key) => (
              <p key={key}>
                <strong>{copy(key)}</strong>
                {' '}
                {metricHint(key)}
              </p>
            ))}
            <p>{copy('rankRisk')}</p>
          </details>
        </div>

        {/* Error state */}
        {isError && (
          <div className="bg-red-500/10 border border-red-500/40 text-red-200 text-sm rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
            <span>{t('unableToLoadLeaderboard')}</span>
            <button
              type="button"
              onClick={() => refetch()}
              className="px-3 py-1.5 rounded-lg bg-red-500/70 text-xs font-semibold hover:bg-red-500/90"
            >
              {t('retry')}
            </button>
          </div>
        )}

        {!isError && (
          <div className="leaderboard-results">
            {/* Loading */}
            {isLoading && (
              <>
                <div className="hidden md:block">
                  <LeaderboardSkeleton rows={8} variant="table" />
                </div>
                <div className="md:hidden">
                  <LeaderboardSkeleton rows={6} variant="card" />
                </div>
              </>
            )}

            {/* Empty state */}
            {!isLoading && !isFetching && !isDateRangeInvalid && items.length === 0 && (
              <p role="status" className="rank-empty">{copy('noRanks')}</p>
            )}

            {/* Data */}
            {items.length > 0 && (
              <>
                <div className="rank-list">
                  {items.map((item, index) => (
                    <LeaderboardCard
                      key={item.address}
                      rank={(currentPage - 1) * leaderboardPageSize + index + 1}
                      item={item}
                      metric={metric}
                      timeframeLabel={timeframeLabel}
                    />
                  ))}
                </div>

                {/* Pagination */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-6">
                  <div className="text-xs text-white/60">
                    {t('leaderboardPage')}
                    {' '}
                    <span className="font-semibold text-white">
                      {currentPage}
                    </span>
                    {' '}
                    {t('leaderboardOf')}
                    {' '}
                    <span className="font-semibold text-white">
                      {totalPages}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentPage <= 1 || isFetching}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border border-white/15 transition-colors ${
                        currentPage <= 1 || isFetching
                          ? 'bg-white/5 text-white/30 cursor-not-allowed'
                          : 'bg-white/5 text-white/80 hover:bg-white/10'
                      }`}
                    >
                      {t('leaderboardPrevious')}
                    </button>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages || isFetching}
                      onClick={() => setPage((p) => (p < totalPages ? p + 1 : p))}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border border-white/15 transition-colors ${
                        currentPage >= totalPages || isFetching
                          ? 'bg-white/5 text-white/30 cursor-not-allowed'
                          : 'bg-white/5 text-white/80 hover:bg-white/10'
                      }`}
                    >
                      {t('leaderboardNext')}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default LeaderboardView;
