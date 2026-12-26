// Drive times are stored as decimal hours (4.04). People read clock time, so
// round to the nearest quarter hour: "4 hr", "2 hr 45 min", "40 min".
export function driveTime(hours) {
  const h = Number(hours);
  if (!h || h < 0) return '';
  if (h < 1) return `${Math.round((h * 60) / 5) * 5} min`;
  const total = Math.round(h * 4) * 15;
  const hr = Math.floor(total / 60);
  const min = total % 60;
  return min ? `${hr} hr ${min} min` : `${hr} hr`;
}
