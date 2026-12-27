import type {
  LeaderboardMetric,
  LeaderboardTimeframe,
} from '../api/leaderboard';

export const LEADERBOARD_TIMEFRAME_OPTIONS: {
  label: string;
  value: LeaderboardTimeframe;
}[] = [
  { label: '7D', value: '7d' },
  { label: '30D', value: '30d' },
  { label: 'All', value: 'all' },
];

export const LEADERBOARD_METRIC_OPTIONS: {
  label: string;
  value: LeaderboardMetric;
}[] = [
  { label: 'Change (USD)', value: 'pnl' },
  { label: 'Change (%)', value: 'roi' },
  { label: 'Token value', value: 'aum' },
  { label: 'Biggest drop', value: 'mdd' },
];
