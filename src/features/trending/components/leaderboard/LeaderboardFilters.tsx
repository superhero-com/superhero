import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar } from 'lucide-react';
import {
  LEADERBOARD_METRIC_OPTIONS,
  LEADERBOARD_TIMEFRAME_OPTIONS,
} from '../../constants/leaderboard';
import type {
  LeaderboardMetric,
  LeaderboardTimeframe,
} from '../../api/leaderboard';

export interface LeaderboardDateRangeInputs {
  startDate: string;
  endDate: string;
}

interface LeaderboardFiltersProps {
  timeframe: LeaderboardTimeframe;
  metric: LeaderboardMetric;
  dateRange: LeaderboardDateRangeInputs;
  onTimeframeChange: (value: LeaderboardTimeframe) => void;
  onMetricChange: (value: LeaderboardMetric) => void;
  onDateRangeChange: (value: LeaderboardDateRangeInputs) => void;
}

const formatDateTimeInput = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 12);
  let formatted = digits.slice(0, 2);

  if (digits.length > 2) formatted += `/${digits.slice(2, 4)}`;
  if (digits.length > 4) formatted += `/${digits.slice(4, 8)}`;
  if (digits.length > 8) formatted += ` ${digits.slice(8, 10)}`;
  if (digits.length > 10) formatted += `:${digits.slice(10, 12)}`;

  return formatted;
};

const DATE_TIME_INPUT_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/;

const toPickerValue = (value: string) => {
  const match = DATE_TIME_INPUT_PATTERN.exec(value);
  if (!match) return '';

  const [, day, month, year, hour, minute] = match;
  return `${year}-${month}-${day}T${hour}:${minute}`;
};

const fromPickerValue = (value: string) => {
  const [datePart, timePart] = value.split('T');
  if (!datePart || !timePart) return '';

  const [year, month, day] = datePart.split('-');
  return `${day}/${month}/${year} ${timePart}`;
};

interface DateTimeRangeInputProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}

const DateTimeRangeInput = ({
  label,
  placeholder,
  value,
  onChange,
}: DateTimeRangeInputProps) => {
  const { t } = useTranslation('trending');
  const pickerRef = useRef<HTMLInputElement>(null);

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;

    picker.focus();
    if (typeof picker.showPicker === 'function') {
      picker.showPicker();
      return;
    }

    picker.click();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={openPicker}
        className="absolute left-2.5 top-2.5 z-10 flex h-5 w-5 items-center justify-center rounded-md text-white/35 transition-colors hover:bg-white/10 hover:text-white/70 focus:outline-none focus:ring-1 focus:ring-[#1161FE]/60"
        aria-label={t('leaderboardFilters.chooseFromCalendar', { label: label.toLowerCase() })}
      >
        <Calendar
          aria-hidden="true"
          className="h-3.5 w-3.5"
        />
      </button>
      <input
        type="text"
        inputMode="numeric"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(formatDateTimeInput(event.target.value))}
        maxLength={16}
        className="w-full h-10 rounded-xl border border-white/10 bg-white/[0.03] pl-9 pr-3 text-xs text-white placeholder:text-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] outline-none backdrop-blur-[10px] transition-all duration-300 hover:bg-white/[0.06] focus:border-[#1161FE] focus:bg-white/[0.06] focus:shadow-[0_0_0_3px_rgba(17,97,254,0.18)]"
        aria-label={t('leaderboardFilters.dateInputFormat', { label })}
      />
      <input
        ref={pickerRef}
        type="datetime-local"
        value={toPickerValue(value)}
        onChange={(event) => onChange(fromPickerValue(event.target.value))}
        className="absolute left-3 top-2.5 h-px w-px opacity-0"
        tabIndex={-1}
        aria-hidden="true"
      />
    </div>
  );
};

export const LeaderboardFilters = ({
  timeframe,
  metric,
  dateRange,
  onTimeframeChange,
  onMetricChange,
  onDateRangeChange,
}: LeaderboardFiltersProps) => {
  const { t } = useTranslation('trending');
  const { t: copy } = useTranslation('discovery');
  const dates = !!(dateRange.startDate || dateRange.endDate);
  const labels = { '7d': 'seven', '30d': 'thirty', all: 'life' };
  return (
    <div className="rank-options">
      <div className="rank-period">
        <span>{copy('range')}</span>
        <div className="story-tabs">
          {LEADERBOARD_TIMEFRAME_OPTIONS.map(({ value }) => (
            <button type="button" key={value} aria-pressed={timeframe === value && !dates} onClick={() => onTimeframeChange(value)}>
              {copy(labels[value])}
            </button>
          ))}
        </div>
      </div>
      <label>
        {copy('rankBy')}
        <select
          value={metric}
          onChange={(event) => onMetricChange(event.target.value as LeaderboardMetric)}
        >
          {LEADERBOARD_METRIC_OPTIONS.map(({ value }) => (
            <option key={value} value={value}>{copy(value)}</option>
          ))}
        </select>
      </label>
      <details>
        <summary>{copy('custom')}</summary>
        <div className="rank-times">
          <span>{t('leaderboardFilters.dateFormatHint')}</span>
          <DateTimeRangeInput
            label={t('leaderboardFilters.startDateLabel')}
            placeholder={t('leaderboardFilters.startPlaceholder')}
            value={dateRange.startDate}
            onChange={(startDate) => onDateRangeChange({
              ...dateRange,
              startDate,
            })}
          />
          <DateTimeRangeInput
            label={t('leaderboardFilters.endDateLabel')}
            placeholder={t('leaderboardFilters.endPlaceholder')}
            value={dateRange.endDate}
            onChange={(endDate) => onDateRangeChange({
              ...dateRange,
              endDate,
            })}
          />
        </div>
      </details>
    </div>
  );
};
