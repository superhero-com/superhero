import moment, { Moment } from 'moment';
import { DATE_LONG } from './constants';

export function formatLongDate(value: string | Moment) {
  const date = moment(value);
  return date.isBefore(moment().subtract(1, 'days'))
    ? date.format(DATE_LONG)
    : date.fromNow();
}
