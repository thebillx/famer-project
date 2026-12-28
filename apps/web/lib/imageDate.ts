/** Satellite dates are UTC days. The year is said only when it is not this one, so an old image never reads as recent. */
export function imageDate(value: string): string {
  const date = new Date(value);
  const thisYear = date.getUTCFullYear() === new Date().getUTCFullYear();
  return new Intl.DateTimeFormat("th-TH", {
    day: "numeric", month: "short", timeZone: "UTC", ...(thisYear ? {} : { year: "numeric" as const })
  }).format(date);
}
