import { useId, useState, type PointerEvent } from 'react'
import { Decimal } from 'decimal.js'
import { dayKey, daysBefore } from './currency'
import { useSlidingIndicator } from './motion'

export const periods = [{ label: '24 h', days: 1 }, { label: '7 j', days: 7 }, { label: '1 mois', days: 30 },
  { label: '3 mois', days: 90 }, { label: '6 mois', days: 183 }, { label: '1 an', days: 365 }, { label: 'Depuis le début', days: Infinity }]
const dateLabel = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const formatDay = (date: string) => dateLabel.format(new Date(date + 'T00:00:00Z'))
const intradayLabel = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })
const timeOf = (point: ChartPoint) => point.at ?? Date.parse(point.date + 'T00:00:00Z')
const labelOf = (point: ChartPoint) => point.at === undefined ? formatDay(point.date) : intradayLabel.format(point.at)

export interface ChartPoint {
  date: string
  at?: number
  value: Decimal | null
  detail?: string
  carried?: boolean
}

const hour = 3_600_000
const hourlyCarryLabel = 'Dernier relevé disponible'
const readingTime = new Intl.DateTimeFormat('fr-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })
type TimedPoint = ChartPoint & { at: number }

export function hourlyChartPoints(readings: TimedPoint[], now: number, closedLabel: (date: string) => string | undefined, throughNow = false) {
  const graph: TimedPoint[] = []
  let index = 0
  const end = throughNow ? now : Math.floor(now / hour) * hour
  for (let at = end - 23 * hour; at <= end; at += hour) {
    while (index < readings.length && readings[index].at <= at) index++
    const previous = readings[index - 1]
    const date = dayKey(at)
    if (!previous || previous.value === null) {
      graph.push({ date, at, value: null })
      continue
    }
    const carried = Boolean(previous.carried) || previous.at <= at - hour
    const origin = previous.carried ? null : 'Relevé de ' + (previous.date === date ? readingTime : intradayLabel).format(previous.at)
    const detail = [carried ? closedLabel(date) ?? hourlyCarryLabel : null, origin,
      carried ? null : previous.detail].filter(Boolean).join(' · ')
    graph.push({ date, at, value: previous.value, carried, detail })
  }
  return graph
}

export function inPeriod<T extends { date: string }>(points: T[], days: number) {
  if (!Number.isFinite(days)) return points
  const cutoff = daysBefore(dayKey(Date.now()), days - 1)
  return points.filter(point => point.date >= cutoff)
}

export function PeriodButtons({ range, choose, minimumDays = 1 }: { range: number; choose: (days: number) => void; minimumDays?: number }) {
  const choices = periods.filter(period => period.days >= minimumDays)
  const indicator = useSlidingIndicator<HTMLDivElement>(String(range))
  return <><div className="segments period-segments motion-segments sliding-nav" ref={indicator} role="group" aria-label="Période">
    {choices.map(period => <button type="button" key={period.label} className="secondary segment-button"
      aria-pressed={range === period.days} onClick={() => choose(period.days)}>{period.label}</button>)}
  </div><label className="period-select"><span>Période</span>
    <select value={String(range)} onChange={event => choose(Number(event.target.value))}>
      {choices.map(period => <option key={period.days} value={String(period.days)}>{period.label}</option>)}
    </select>
  </label></>
}

export default function DailyChart({ points, label, format, empty, connectGaps = false, stepDays = false, stepCarry = false }: {
  points: ChartPoint[]
  label: string
  format: (value: Decimal) => string
  empty: string
  connectGaps?: boolean
  stepDays?: boolean
  stepCarry?: boolean
}) {
  const fillId = useId()
  const [selectedTime, setSelectedTime] = useState<number>()
  const readings = points.filter(point => point.value !== null)
  const values = readings.map(point => point.value!)
  const first = points[0]
  const last = points.at(-1)
  const selectedIndex = readings.findIndex(point => timeOf(point) === selectedTime)
  const activeIndex = selectedIndex < 0 ? readings.length - 1 : selectedIndex
  const active = readings[activeIndex]
  if (!values.length || !active || !first || !last) return <p className="history-empty">{empty}</p>
  if (values.length === 1) return <div className="history-empty single-reading">
    <strong>{format(active.value!)}</strong>
    <span>{labelOf(active)}{active.detail ? ' · ' + active.detail : ''}</span>
    <p>L’historique se construit. Un seul relevé est disponible sur cette période.</p>
  </div>
  const min = values.reduce((total, value) => Decimal.min(total, value), values[0])
  const max = values.reduce((total, value) => Decimal.max(total, value), values[0])
  const spread = max.minus(min)
  const start = timeOf(first)
  const duration = timeOf(last) - start
  const coords = points.map(point => point.value === null ? null : {
    point, x: duration === 0 ? 350 : 24 + 652 * (timeOf(point) - start) / duration,
    y: spread.eq(0) ? 85 : 150 - 128 * point.value.minus(min).div(spread).toNumber(),
  })
  const activeCoord = coords.find(item => item?.point === active)
  const segments: NonNullable<typeof coords[number]>[][] = []
  coords.forEach((item, index) => {
    if (!item) return
    const previous = coords[index - 1]
    const contiguous = previous && timeOf(item.point) - timeOf(previous.point) <= (item.point.at === undefined ? 86400000 : 3600000)
    if (!contiguous) segments.push([])
    segments.at(-1)!.push(item)
  })
  const paths = segments.map(segment => {
    const start = segment[0]
    return segment.slice(1).reduce((path, point, index) => {
      const previous = segment[index]
      if (stepCarry && (previous.point.carried || point.point.carried)) {
        return path + ' H' + point.x.toFixed(2) + ' V' + point.y.toFixed(2)
      }
      const middle = ((previous.x + point.x) / 2).toFixed(2)
      return path + ' C' + middle + ' ' + previous.y.toFixed(2) + ' ' + middle + ' ' + point.y.toFixed(2)
        + ' ' + point.x.toFixed(2) + ' ' + point.y.toFixed(2)
    }, 'M' + start.x.toFixed(2) + ' ' + start.y.toFixed(2))
  })

  const hasGaps = connectGaps && segments.length > 1
  // Join the existing endpoints without adding selectable readings.
  const traces = hasGaps ? [{
    path: paths.map((path, index) => index === 0 ? path : 'L' + path.slice(1)).join(' '),
    start: segments[0][0].x,
    end: segments.at(-1)!.at(-1)!.x,
    hasArea: true,
  }] : segments.map((segment, index) => ({
    path: paths[index],
    start: segment[0].x,
    end: segment.at(-1)!.x,
    hasArea: segment.length > 1,
  }))
  const line = traces.map(trace => trace.path).join(' ')

  function selectNearest(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!bounds.width) return
    const pointer = (event.clientX - bounds.left) * 700 / bounds.width
    const nearest = coords.reduce<typeof coords[number]>((best, item) =>
      item && (!best || Math.abs(pointer - item.x) < Math.abs(pointer - best.x)) ? item : best, null)
    if (nearest) setSelectedTime(timeOf(nearest.point))
  }

  return <>
    <div className="chart-plot chart-enter">
    <p className="history-readout"><strong>{format(active.value!)}</strong><span className="chart-readout-context"><span>{labelOf(active)}</span>{active.detail && <small>{active.detail}</small>}</span></p>
    <div className="chart-scale" aria-hidden="true">
      <span>{format(max)}</span><span>{format(min.plus(spread.div(2)))}</span><span>{format(min)}</span>
    </div>
    <svg className={values.length <= 3 ? 'history-chart compact-chart' : 'history-chart'} viewBox="0 0 700 175" preserveAspectRatio="none" role="group" aria-label={label}
      onPointerDown={selectNearest} onPointerMove={selectNearest}>
      <defs><linearGradient id={fillId} x2="0" y2="100%"><stop offset="0%" stopColor="var(--accent)" stopOpacity=".22" />
        <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
      {[22, 85, 150].map(y => <line key={y} x1="24" x2="676" y1={y} y2={y} />)}
      {traces.map(({ path, start, end, hasArea }, index) => hasArea
        ? <path className="chart-area" key={index} d={path + ' L' + end + ' 150 L' + start + ' 150 Z'} style={{ fill: 'url(#' + fillId + ')' }} />
        : null)}
      <path d={line} className="chart-glow" aria-hidden="true" />
      <path d={line} className="chart-line" />
      {activeCoord && <line className="chart-crosshair" x1={activeCoord.x}
        x2={activeCoord.x} y1="22" y2="150" />}
      {coords.map(item => item && <circle key={timeOf(item.point)} cx={item.x} cy={item.y} r={active === item.point ? 5 : 3} className={(active === item.point ? 'active-point' : 'chart-point') + (item.point.carried ? ' chart-hourly-carry' : '')}
        tabIndex={active === item.point ? 0 : -1} onFocus={() => setSelectedTime(timeOf(item.point))}
        onPointerEnter={() => setSelectedTime(timeOf(item.point))} onClick={() => setSelectedTime(timeOf(item.point))}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const circles = [...event.currentTarget.ownerSVGElement!.querySelectorAll('circle')]
          const next = circles[circles.indexOf(event.currentTarget) + (event.key === 'ArrowLeft' ? -1 : 1)]
          next?.focus()
        }} aria-label={labelOf(item.point) + ' · ' + format(item.point.value!) + (item.point.detail ? ' · ' + item.point.detail : '')}>
        <title>{labelOf(item.point) + ' · ' + format(item.point.value!) + (item.point.detail ? ' · ' + item.point.detail : '')}</title></circle>)}
    </svg></div>
    <div className="history-axis"><span>{labelOf(first)}</span><span>{first !== last && labelOf(last)}</span></div>
    {stepDays && <div className="chart-day-navigation" role="group" aria-label="Parcourir les dates du graphique">
      <button type="button" className="icon-button" aria-label="Point précédent" disabled={activeIndex === 0}
        onClick={() => setSelectedTime(timeOf(readings[activeIndex - 1]))}>‹</button>
      <span className="sr-only" aria-live="polite">{labelOf(active)} · {format(active.value!)}{active.detail ? ' · ' + active.detail : ''}</span>
      <button type="button" className="icon-button" aria-label="Point suivant" disabled={activeIndex === readings.length - 1}
        onClick={() => setSelectedTime(timeOf(readings[activeIndex + 1]))}>›</button>
    </div>}
    {hasGaps && <p className="hint">Aucun relevé intermédiaire sur certains intervalles.</p>}
  </>
}
