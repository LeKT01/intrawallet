import { Decimal } from 'decimal.js'
import { dayKey, daysBefore } from './currency.ts'
import type { HistoryPoint } from './ledger.ts'
import { marketClosedDay } from './marketCalendar.ts'
import type { Category } from './portfolio.ts'

const closedMarketDetail = 'Marchés fermés · dernières clôtures'
const anchorDate = new Intl.DateTimeFormat('fr-CH', { dateStyle: 'short', timeZone: 'UTC' })
const carriedAllocationDetail = 'Marchés fermés · dernière répartition connue'

/** Build daily percentages; a hollow point repeats a full snapshot, never a new crypto quote. */
export function allocationChartPoints(history: readonly HistoryPoint[], category: Category, today = dayKey(Date.now())) {
  const observed = history.map(point => ({
    date: point.date,
    value: point.allocation && point.value?.gt(0)
      ? (point.allocation[category] ?? new Decimal(0)).div(point.value) : null,
    // Use each historical mix, not today's positions. Unknown incomplete readings can use the last
    // complete mix, but a recorded transition to crypto-only explicitly prevents carrying.
    weekendEligible: point.hasEquityHoldings ?? (point.allocation
      ? Boolean(point.allocation.stock?.gt(0) || point.allocation.etf?.gt(0)) : undefined),
    equityVenues: point.equityVenues,
    carried: Boolean(point.closedMarketCarry),
    detail: point.closedMarketCarry ? closedMarketDetail
      : point.usesClosedMarketPrices ? 'Marchés fermés · dernières cotations des actions et ETF incluses'
      : point.reconstructed ? 'Reconstitution' : point.usedOlderPrices ? 'Cours antérieurs inclus' : undefined,
  }))
  type Point = (typeof observed)[number]
  const graph: Omit<Point, 'weekendEligible' | 'equityVenues'>[] = []
  let lastComplete: Point | undefined
  let equityHeld = false
  let venues: readonly string[] = []

  function add(date: string, point?: Point) {
    if (point?.weekendEligible !== undefined && point.weekendEligible !== equityHeld) {
      // Do not reuse an old allocation across an observed transition in or out of equities.
      lastComplete = undefined
      equityHeld = point.weekendEligible
      venues = []
    }
    if (point?.equityVenues !== undefined) venues = point.equityVenues
    const closed = equityHeld && (marketClosedDay('', date)
      || (venues.length > 0 && venues.every(venue => marketClosedDay(venue, date))))
    if (point?.value != null) {
      // Only ledger readings, not display-only placeholders, can become anchors.
      lastComplete = point
      const { weekendEligible: _weekendEligible, equityVenues: _equityVenues, ...entry } = point
      graph.push(closed && !point.detail?.startsWith('Marchés fermés')
        ? { ...entry, detail: ['Marchés fermés', point.detail].filter(Boolean).join(' · ') }
        : entry)
    } else if (closed && lastComplete?.value != null) {
      graph.push({ date, value: lastComplete.value, carried: true, detail: carriedAllocationDetail
        + ' du ' + anchorDate.format(new Date(lastComplete.date + 'T00:00:00Z')) })
    } else if (point) {
      const { weekendEligible: _weekendEligible, equityVenues: _equityVenues, ...entry } = point
      graph.push(entry)
    }
  }

  let previous: Point | undefined
  for (const point of observed) {
    if (previous && lastComplete && equityHeld) {
      for (let date = daysBefore(previous.date, -1); date < point.date; date = daysBefore(date, -1)) add(date)
    }
    add(point.date, point)
    previous = point
  }
  if (previous && lastComplete && equityHeld) {
    for (let date = daysBefore(previous.date, -1); date <= today; date = daysBefore(date, -1)) add(date)
  }
  return graph
}
