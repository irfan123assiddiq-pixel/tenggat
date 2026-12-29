export function phase(now = new Date()) {
  const h = now.getHours()
  if (h < 5 || h >= 18) return 'night'
  if (h < 11) return 'morning'
  if (h < 15) return 'day'
  return 'evening'
}
