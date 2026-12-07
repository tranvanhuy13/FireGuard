import { format, isValid } from 'date-fns';

type DateInput = string | number | Date | null | undefined;

// The backend sometimes sends "YYYY-MM-DD HH:mm:ss" (space instead of "T").
// That is not valid ISO and older Safari rejects it, so normalize it first.
const SPACE_SEPARATED = /^(\d{4}-\d{2}-\d{2}) (\d{2}:)/;

function toValidDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const raw = typeof value === 'string' ? value.trim().replace(SPACE_SEPARATED, '$1T$2') : value;
  const d = raw instanceof Date ? raw : new Date(raw);
  return isValid(d) ? d : null;
}

export function formatDateTime(value: DateInput): string {
  const d = toValidDate(value);
  return d ? format(d, 'dd/MM/yyyy HH:mm:ss') : '-';
}

export function formatClockTime(value: DateInput): string {
  const d = toValidDate(value);
  return d ? format(d, 'HH:mm:ss') : '-';
}
