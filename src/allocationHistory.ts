import { Decimal } from 'decimal.js'
import { dayKey } from './currency.ts'
import type { HistoryPoint } from './ledger.ts'
import { carryWeekendChartPoints, weekendCarryLabel } from './marketCalendar.ts'
import type { Category } from './portfolio.ts'

const closedMarketDetail = 'Marchés fermés · dernières clôtures'
const carriedAllocationDetail = 'Marchés actions et ETF fermés · dernière répartition connue'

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
    carried: Boolean(point.closedMarketCarry),
    detail: point.closedMarketCarry ? closedMarketDetail
      : point.usesClosedMarketPrices ? 'Marchés fermés · dernières cotations des actions et ETF incluses'
      : point.reconstructed ? 'Reconstitution' : point.usedOlderPrices ? 'Cours antérieurs inclus' : undefined,
  }))
  return carryWeekendChartPoints(observed, today, (point, missing) => point.weekendEligible === true && missing?.weekendEligible !== false)
    .map(({ weekendEligible: _weekendEligible, ...point }) => point.detail === weekendCarryLabel
      ? { ...point, carried: true, detail: carriedAllocationDetail } : point)
}
