import assert from 'node:assert/strict'
import test from 'node:test'
import { Decimal } from 'decimal.js'
import { allocationChartPoints } from '../src/allocationHistory.ts'
import { closingSessionForClosedDay, marketClosedDay } from '../src/marketCalendar.ts'

function point(date, values, extra = {}) {
  const allocation = values && Object.fromEntries(Object.entries(values).map(([key, amount]) => [key, new Decimal(amount)]))
  const value = values && new Decimal(Object.values(values).reduce((sum, amount) => sum + amount, 0))
  return { date, at: Date.parse(date + 'T12:00:00Z'), value, allocation, netFlows: null, result: null, ...extra }
}

test('les week-ends reprennent la dernière répartition sans combler les jours de cotation', () => {
  const history = [
    point('2026-11-13', { stock: 30, etf: 70 }),
    point('2026-11-14', null),
    point('2026-11-16', null),
    point('2026-11-19', { stock: 45, etf: 55 }),
  ]
  const chart = allocationChartPoints(history, 'etf', '2026-11-22')
  assert.deepEqual(chart.map(p => [p.date, p.value?.toFixed() ?? null, p.carried]), [
    ['2026-11-13', '0.7', false], ['2026-11-14', '0.7', true], ['2026-11-15', '0.7', true],
    ['2026-11-16', null, false], ['2026-11-19', '0.55', false],
    ['2026-11-21', '0.55', true], ['2026-11-22', '0.55', true],
  ])
  assert.match(chart[1].detail, /Marchés.*fermés.*dernière répartition/)
  assert.equal(history[1].value, null)
  const sold = allocationChartPoints([history[0], point('2026-11-14', null, { hasEquityHoldings: false })], 'etf', '2026-11-15')
  assert.equal(sold.at(-1).value, null)
})

test('les relevés réels du week-end et la variation crypto restent visibles', () => {
  const history = [
    point('2026-11-13', { stock: 40, crypto: 60 }),
    point('2026-11-14', { stock: 40, crypto: 40 }, { usedOlderPrices: true }),
    point('2026-11-16', { stock: 50, crypto: 50 }),
  ]
  const chart = allocationChartPoints(history, 'crypto', '2026-11-16')
  assert.deepEqual(chart.map(p => [p.date, p.value.toFixed(), p.carried]), [
    ['2026-11-13', '0.6', false], ['2026-11-14', '0.5', false], ['2026-11-15', '0.5', true], ['2026-11-16', '0.5', false],
  ])
  assert.match(chart[1].detail, /Cours antérieurs inclus/)
  assert.match(chart[2].detail, /dernière répartition connue/)
  const cryptoOnly = [point('2026-11-13', { crypto: 60 }), point('2026-11-16', { crypto: 40 })]
  assert.deepEqual(allocationChartPoints(cryptoOnly, 'crypto', '2026-11-16').map(p => p.date), ['2026-11-13', '2026-11-16'])
})

test('les dernières clôtures reconstituées sont identifiées et prolongent la série le dimanche', () => {
  const history = [
    point('2026-11-13', { stock: 40, etf: 60 }),
    point('2026-11-14', { stock: 39, etf: 61 }, { closedMarketCarry: true, reconstructed: true }),
  ]
  const chart = allocationChartPoints(history, 'stock', '2026-11-15')
  assert.deepEqual(chart.map(p => [p.date, p.value.toFixed(), p.carried]), [
    ['2026-11-13', '0.4', false], ['2026-11-14', '0.39', true], ['2026-11-15', '0.39', true],
  ])
  assert.match(chart[1].detail, /dernières clôtures/)
})

test('un jour férié connu ne prolonge la répartition que si toutes les places détenues sont fermées', async () => {
  const { replay } = await import('../src/ledger.ts')
  const at = Date.parse('2026-11-25T20:45:00Z')
  const opening = (reference, listing) => ({
    id: reference, name: reference, reference, listing, category: 'stock', platform: 'Test', quantity: '1',
    initialValue: '90', valuation: null, cost: { kind: 'exact', amount: '90' }, createdAt: at - 86400000,
  })
  const closing = position => ({
    id: position.id + '-close', kind: 'market', target: 'stock/' + position.reference, timing: 'close',
    at, sourceAt: at, price: '100', source: 'Clôture',
  })
  const us = opening('AAPL', 'XNAS:AAPL')
  const swiss = opening('NESN', 'XSWX:NESN')
  const missingWeekday = '2026-11-26' // Thanksgiving (US), but a normal session on SIX.
  const historyFor = positions => replay({ positions, operations: [], marks: positions.map(closing) },
    [], undefined, false, missingWeekday).history
  const chart = allocationChartPoints(historyFor([us]), 'stock', missingWeekday)
  assert.equal(chart.at(-1).date, missingWeekday)
  assert.equal(chart.at(-1).value.toFixed(), '1')
  assert.equal(chart.at(-1).carried, true)
  assert.match(chart.at(-1).detail, /dernières clôtures/)
  assert.equal(historyFor([us, swiss]).some(point => point.date === missingWeekday), false)
  const unverified = replay({ positions: [us], operations: [], marks: [{ ...closing(us), timing: 'reported' }] },
    [], undefined, false, missingWeekday).history
  assert.equal(unverified.some(point => point.date === missingWeekday), false)
})

test('un cours crypto réel de samedi est combiné avec une cotation ETF fiable de vendredi', async () => {
  const { replay } = await import('../src/ledger.ts')
  const friday = Date.parse('2026-11-13T17:00:00Z')
  const saturday = friday + 86400000
  const opening = (category, reference, listing) => ({
    id: reference, name: reference, reference, listing, category, platform: 'Test', quantity: '1',
    initialValue: '80', valuation: null, cost: null, createdAt: friday - 86400000,
  })
  const etf = opening('etf', 'IE00B3XXRP09', 'TGAT:VUSA')
  const crypto = opening('crypto', 'BTC')
  const quote = (position, when, price) => ({
    id: position.id + when, kind: 'market', target: position.category + '/' + position.reference,
    price, at: when, sourceAt: when, source: 'Fournisseur', timing: 'reported',
  })
  const input = { positions: [etf, crypto], operations: [], marks: [quote(etf, friday, '100'), quote(crypto, friday, '100')] }
  const history = replay(input, [quote(crypto, saturday, '150')]).history
  const chart = allocationChartPoints(history, 'crypto', '2026-11-14')
  assert.equal(chart.at(-1).date, '2026-11-14')
  assert.equal(chart.at(-1).value.toFixed(), '0.6')
  assert.equal(chart.at(-1).carried, false)
  assert.match(chart.at(-1).detail, /dernières cotations/)
  const beforeFriday = { ...input, marks: [quote(etf, friday - 86400000, '100'), quote(crypto, friday, '100')] }
  assert.equal(replay(beforeFriday, [quote(crypto, saturday, '150')]).history.at(-1).value, null)
  const noTimestamp = { ...input, marks: [{ ...quote(etf, friday, '100'), source: 'Tradegate · relevé' }, quote(crypto, friday, '100')] }
  assert.equal(replay(noTimestamp, [quote(crypto, saturday, '150')]).history.at(-1).value, null)
})

test('un week-end après une séance incomplète reprend le dernier relevé daté pour chaque catégorie', () => {
  const observed = [
    point('2026-11-12', { stock: 20, etf: 30, crypto: 50 }),
    point('2026-11-13', null, { hasEquityHoldings: true }),
    point('2026-11-17', { stock: 40, etf: 30, crypto: 30 }),
  ]
  for (const [category, expected] of [['stock', '0.2'], ['etf', '0.3'], ['crypto', '0.5']]) {
    const view = allocationChartPoints(observed, category, '2026-11-17')
    for (const date of ['2026-11-14', '2026-11-15']) {
      const weekend = view.find(p => p.date === date)
      assert.equal(weekend.value.toFixed(), expected)
      assert.equal(weekend.carried, true)
      assert.match(weekend.detail, /12\.11\.26/)
    }
    assert.equal(view.find(p => p.date === '2026-11-13').value, null)
    assert.ok(!view.some(p => p.date === '2026-11-16'))
    assert.equal(view[0].date, '2026-11-12')
  }
})

test('les fermetures distantes restent lisibles sans remplir les jours ouverts ni réutiliser une allocation invalidée', () => {
  const initial = point('2026-11-02', { stock: 20, crypto: 80 })
  const later = point('2026-11-17', { stock: 20, crypto: 80 })
  const chart = allocationChartPoints([initial, later], 'crypto', '2026-11-17')
  assert.ok(chart.some(p => p.date === '2026-11-07' && p.carried))
  for (const date of ['2026-11-14', '2026-11-15']) {
    const closedDay = chart.find(p => p.date === date)
    assert.equal(closedDay?.value.toFixed(), '0.8')
    assert.match(closedDay.detail, /02\.11\.26/)
  }
  assert.ok(!chart.some(p => ['2026-11-13', '2026-11-16'].includes(p.date)))
  const transition = allocationChartPoints([
    initial,
    point('2026-11-05', null, { hasEquityHoldings: false }),
    point('2026-11-06', null, { hasEquityHoldings: true }),
    later,
  ], 'crypto', '2026-11-17')
  assert.ok(!transition.some(p => p.carried))
})


test('chaque date de fermeture consécutive reprend le relevé daté, même séparée par une séance non renseignée', () => {
  const before = point('2026-12-15', { stock: 20, crypto: 80 }, { equityVenues: ['SW'] })
  const after = point('2026-12-28', { stock: 30, crypto: 70 }, { equityVenues: ['SW'] })
  const dates = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']
  for (const history of [[before], [before, after]]) {
    const chart = allocationChartPoints(history, 'stock', '2026-12-28')
    assert.deepEqual(chart.filter(p => dates.includes(p.date)).map(p => [p.date, p.value.toFixed()]), dates.map(date => [date, '0.2']))
    assert.ok(chart.filter(p => dates.includes(p.date)).every(p => /Marchés fermés.*15\.12\.26/.test(p.detail)))
    assert.ok(!chart.some(p => p.date === '2026-12-23'))
  }
  const mixed = allocationChartPoints([{ ...before, equityVenues: ['SW', 'US'] }, after], 'stock', '2026-12-28')
  assert.ok(!mixed.some(p => p.date === '2026-12-24')) // SIX fermée, séance écourtée aux États-Unis.
  assert.ok(mixed.some(p => p.date === '2026-12-25'))
})


test('Tradegate, SIX et Xetra ferment quatre jours consécutifs fin 2026', () => {
  const closures = ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']
  for (const venue of ['TGAT', 'XSWX', 'XETR']) {
    for (const date of closures) assert.equal(closingSessionForClosedDay(venue, date), '2026-12-30')
    const points = allocationChartPoints([
      point('2026-12-30', { etf: 55, crypto: 45 }, { equityVenues: [venue] }),
      point('2027-01-04', { etf: 75, crypto: 25 }, { equityVenues: [venue] }),
    ], 'etf', '2027-01-05')
    assert.deepEqual(points.slice(1, -1).map(p => [p.date, p.value.toFixed()]), closures.map(date => [date, '0.55']))
    for (const carried of points.slice(1, -1)) assert.match(carried.detail, /Marchés fermés.*30\.12\.26/)
    assert.equal(points.at(-1).value.toFixed(), '0.75')
  }
  for (const date of ['2026-12-30','2027-01-04','2027-05-06','2027-05-17']) assert.equal(marketClosedDay('TGAT', date), false)
  assert.equal(marketClosedDay('XETR', '2027-05-06'), false)
  assert.equal(marketClosedDay('XSWX', '2027-05-06'), true)
})
