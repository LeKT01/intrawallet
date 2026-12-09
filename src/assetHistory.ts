import { dayKey, daysBefore } from './currency.ts'
import type { ChartPoint } from './DailyChart'
import type { Mark } from './ledger.ts'
import { marketClosedDay } from './marketCalendar.ts'

const dateLabel = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const closedDetail = 'Marché fermé'

export function assetHistoryPoints(
  marks: readonly Mark[],
  today: string,
  convert: (price: string, date: string) => ChartPoint['value'],
  closure?: { venue: string; demo: boolean },
): ChartPoint[] {
  const dates = new Map<string, Mark>()
  for (const mark of marks) {
    const date = dayKey(mark.sourceAt)
    if (date > today) continue
    if (closure?.demo && marketClosedDay(closure.venue, date)) continue
    const previous = dates.get(date)
    if (!previous || mark.sourceAt > previous.sourceAt || (mark.sourceAt === previous.sourceAt && mark.at > previous.at)) dates.set(date, mark)
  }
  const observed = [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([date, mark]) => ({
    date, value: mark.price === null ? null : convert(mark.price, date), detail: mark.source,
  }))
  const graph: ChartPoint[] = []
  let anchor: ChartPoint | undefined
  let previousDate: string | undefined
  const isClosed = (date: string) => Boolean(closure && marketClosedDay(closure.venue, date))

  function carry(date: string) {
    if (!anchor) return
    const reason = isClosed(date) ? closedDetail : 'Aucun nouveau relevé'
    graph.push({ date, value: anchor.value, carried: true, detail: reason
      + ' · Dernier prix disponible du ' + dateLabel.format(new Date(anchor.date + 'T00:00:00Z')) })
  }

  for (const point of observed) {
    if (previousDate && anchor) {
      for (let date = daysBefore(previousDate, -1); date < point.date; date = daysBefore(date, -1)) carry(date)
    }
    if (point.value === null && anchor) carry(point.date)
    else {
      graph.push(isClosed(point.date) ? { ...point, detail: closedDetail + ' · ' + point.detail } : point)
      if (point.value !== null) anchor = point
    }
    previousDate = point.date
  }
  if (previousDate && anchor) {
    for (let date = daysBefore(previousDate, -1); date <= today; date = daysBefore(date, -1)) carry(date)
  }
  return graph
}
