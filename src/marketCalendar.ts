import { daysBefore } from './currency.ts'

const us = ['XNAS', 'XNYS', 'ARCX', 'XASE', 'BATS', 'US']
const schedules: Record<string, [string, number, number]> = {
  US: ['America/New_York', 570, 960],
  SW: ['Europe/Zurich', 540, 1050],
  XETRA: ['Europe/Berlin', 540, 1050],
  TGAT: ['Europe/Berlin', 450, 1320],
}
const holidays: Record<string, string[]> = {
  US: ['2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
    '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24'],
  // SIX official Trading Calendar (market holidays, not currency/settlement holidays).
  SW: ['2026-01-01','2026-01-02','2026-04-03','2026-04-06','2026-05-01','2026-05-14','2026-05-25','2026-12-24','2026-12-25','2026-12-31',
    '2027-01-01','2027-03-26','2027-03-29','2027-05-06','2027-05-17','2027-12-24','2027-12-31'],
  // https://www.cashmarket.deutsche-boerse.com/cash-en/trading/trading-calendar-and-trading-hours
  XETRA: ['2026-01-01','2026-04-03','2026-04-06','2026-05-01','2026-12-24','2026-12-25','2026-12-31',
    '2027-01-01','2027-03-26','2027-03-29','2027-12-24','2027-12-31'],
  // https://www.tradegatebsx.com/handelskalender.php?lang=en
  TGAT: ['2026-01-01','2026-04-03','2026-04-06','2026-05-01','2026-12-24','2026-12-25','2026-12-31',
    '2027-01-01','2027-03-26','2027-03-29','2027-12-24','2027-12-31'],
}
const earlyUS = new Set(['2026-11-27', '2026-12-24', '2027-11-26'])
const formatters = new Map<string, Intl.DateTimeFormat>()
const venueFor = (venue: string) => us.includes(venue) ? 'US' : ({ XSWX: 'SW', XETR: 'XETRA' }[venue] ?? venue)

function clock(at: number, zone: string) {
  if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }))
  const [date, time] = formatters.get(zone)!.format(at).split(' ')
  const [hour, minute] = time.split(':').map(Number)
  return { date, minute: hour * 60 + minute }
}

export function marketClosedDay(venue: string, date: string) {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay()
  return weekday === 0 || weekday === 6 || Boolean(holidays[venueFor(venue)]?.includes(date))
}

/** The session preceding a closed calendar day, or null on a trading day. */
export function closingSessionForClosedDay(venue: string, date: string) {
  if (!marketClosedDay(venue, date)) return null
  do { date = daysBefore(date, 1) } while (marketClosedDay(venue, date))
  return date
}

function closeMinute(venue: string, date: string) {
  return venue === 'US' && earlyUS.has(date) ? 780 : (schedules[venue]?.[2] ?? 1050)
}

export function marketOpen(venue: string, at: number) {
  venue = venueFor(venue)
  const schedule = schedules[venue]
  if (!schedule) return null
  const local = clock(at, schedule[0])
  return !marketClosedDay(venue, local.date) && local.minute >= schedule[1] && local.minute < closeMinute(venue, local.date)
}

export function latestClosingDay(venue: string, at: number) {
  venue = venueFor(venue)
  const local = clock(at, schedules[venue]?.[0] ?? 'Europe/Zurich')
  let date = local.minute >= closeMinute(venue, local.date) + 120 ? local.date : daysBefore(local.date, 1)
  while (marketClosedDay(venue, date)) date = daysBefore(date, 1)
  return date
}

export function closeTimestamp(venue: string, day: string) {
  venue = venueFor(venue)
  const noon = Date.parse(day + 'T12:00:00Z')
  return noon + (closeMinute(venue, day) - clock(noon, schedules[venue]?.[0] ?? 'Europe/Zurich').minute) * 60000
}

export const weekendCarryLabel = 'Marchés actions et ETF fermés · dernier relevé du portefeuille'

/** Adds display points during weekend closures without changing recorded history. */
export function carryWeekendChartPoints<T extends { date: string; value: unknown; detail?: string }>(
  points: readonly T[], today: string, canCarry: (point: T, missing?: T) => boolean = () => true,
) {
  const display: (typeof points)[number][] = []
  let previous: (typeof points)[number] | undefined
  for (const next of [...points, undefined]) {
    const limit = next ? daysBefore(next.date, 1) : today
    if (previous && previous.value !== null && canCarry(previous)) {
      for (let date = daysBefore(previous.date, -1); date <= limit && marketClosedDay('', date); date = daysBefore(date, -1)) {
        display.push({ ...previous, date, detail: weekendCarryLabel })
      }
    }
    if (next) {
      const last = display.at(-1)
      previous = next.value === null && last?.value != null && canCarry(last, next)
        && last.date === daysBefore(next.date, 1) && marketClosedDay('', next.date)
        ? { ...last, date: next.date, detail: weekendCarryLabel }
        : next
      display.push(previous)
    }
  }
  return display
}
