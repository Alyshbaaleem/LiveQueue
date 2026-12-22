/**
 * Validates an IANA timezone identifier (rejects abbreviations like PST/PKT).
 */
export function isValidTimeZone(timezone) {
  if (typeof timezone !== 'string') return false;
  const tz = timezone.trim();
  if (!tz || (tz !== 'UTC' && !tz.includes('/'))) {
    return false;
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats a Date as YYYY-MM-DD in the given IANA timezone.
 */
export function getDateKey(timezone = 'Asia/Karachi', date = new Date()) {
  if (!isValidTimeZone(timezone)) {
    throw new Error(`Invalid IANA timezone: ${timezone}`);
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}
