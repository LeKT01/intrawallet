import { expect, test } from '@playwright/test'

test.use({ hasTouch: true })

test('Analyses signale les points repris le week-end sans combler un jour ouvré manquant', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-11-18T10:05:00Z'))
  await page.addInitScript(() => localStorage.setItem('portefeuille.auto-refresh', 'off'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Ajoute ton premier investissement' })).toBeVisible()

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('portefeuille-local')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(['positions', 'marks'], 'readwrite')
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(transaction.error)
        transaction.objectStore('positions').put({
          id: 'analysis-weekend-example', category: 'stock', reference: 'MANUAL:EXAMPLE',
          name: 'Action fictive', platform: 'Test', createdAt: Date.parse('2026-11-11T12:00:00Z'),
          quantity: '1', valuation: null, cost: { kind: 'exact', amount: '100' },
        })
        for (const [i, date] of ['2026-11-13T16:00:00Z', '2026-11-17T16:00:00Z'].entries()) {
          const at = Date.parse(date)
          transaction.objectStore('marks').put({
            id: 'analysis-example-mark-' + i, kind: 'market', target: 'stock/MANUAL:EXAMPLE',
            price: String(110 + i), at, sourceAt: at, source: 'Cours fictif',
          })
        }
      })
    } finally {
      db.close()
    }
  })

  await page.goto('/#analytics')
  await page.reload()
  const panel = page.locator('section.chart-panel', { has: page.getByRole('heading', { name: 'Évolution de la répartition' }) })
  await panel.getByLabel('Catégorie historique').selectOption('stock')
  await expect(panel.locator('circle.chart-hourly-carry').filter({ has: page.locator('title', { hasText: '14 nov. 2026' }) })).toHaveCount(1)
  await expect(panel.locator('circle.chart-hourly-carry').filter({ has: page.locator('title', { hasText: '15 nov. 2026' }) })).toHaveCount(1)
  await expect(panel.locator('circle').filter({ has: page.locator('title', { hasText: '16 nov. 2026' }) })).toHaveCount(0)
  await panel.locator('circle.chart-hourly-carry').filter({ has: page.locator('title', { hasText: '14 nov. 2026' }) }).tap()
  const readout = panel.locator('.history-readout')
  await expect(readout).toContainText('14 nov. 2026')
  await expect(readout).toContainText('Marchés fermés')
  await expect(readout.locator('strong')).toHaveText('100%')
  await panel.getByRole('button', { name: 'Point suivant' }).tap()
  await expect(readout).toContainText('15 nov. 2026')
  await expect(readout.locator('strong')).toHaveText('100%')
})

test('Analyses garde les mêmes règles de lecture avec chaque période et catégorie, malgré les filtres courants', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'))
  await page.addInitScript(() => localStorage.setItem('portefeuille.auto-refresh', 'off'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Ajoute ton premier investissement' })).toBeVisible()

  const dates = ['2025-08-12', '2026-02-02', '2026-06-10', '2026-09-15', '2026-10-28', '2026-11-16', '2026-11-18', '2026-11-20']
  await page.evaluate(async dates => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('portefeuille-local')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['positions', 'marks'], 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        const kinds = ['stock', 'etf', 'crypto'] as const
        for (const [j, category] of kinds.entries()) {
          const reference = 'MANUAL:ANALYSIS-' + j
          tx.objectStore('positions').put({
            id: 'analysis-matrix-' + j, category, reference, name: 'Actif fictif ' + j,
            platform: j === 2 ? 'Plateforme B' : 'Plateforme A',
            createdAt: Date.parse('2025-07-01T12:00:00Z'), quantity: '1',
            valuation: null, cost: { kind: 'exact', amount: '100' },
          })
          for (const [i, date] of dates.entries()) {
            const at = Date.parse(date + 'T16:00:00Z')
            tx.objectStore('marks').put({
              id: 'analysis-matrix-quote-' + j + '-' + i, kind: 'market',
              target: category + '/' + reference, price: String(100 + 20 * j + i * (j + 1)),
              at, sourceAt: at, source: 'Cours fictif',
            })
          }
        }
      })
    } finally {
      db.close()
    }
  }, dates)

  await page.goto('/#analytics')
  await page.reload()
  const panel = page.locator('section.chart-panel', { has: page.getByRole('heading', { name: 'Évolution de la répartition' }) })
  const dateLabel = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const point = (date: string) => panel.locator('circle').filter({
    has: page.locator('title', { hasText: new RegExp('^' + dateLabel.format(new Date(date + 'T00:00:00Z')) + ' · ') }),
  })
  const ranges = panel.locator('.period-select select')
  await expect(ranges).toBeVisible()
  const options = await ranges.locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))
  expect(options).toEqual(['7', '30', '90', '183', '365', 'Infinity'])
  for (const [index, range] of options.entries()) {
    await ranges.selectOption(range)
    const oldest = dates[5 - index]
    for (const category of ['stock', 'etf', 'crypto']) {
      await panel.getByLabel('Catégorie historique').selectOption(category)
      await expect(point(oldest)).toHaveCount(1)
      if (index < options.length - 1) await expect(point(dates[4 - index])).toHaveCount(0)
      await expect(point('2026-11-19')).toHaveCount(0)
      await expect(panel.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+$/)
      await expect(panel.locator('.chart-gap-bridge')).toHaveCount(0)
      await expect(point('2026-11-21').locator('title')).toContainText('Marchés fermés')
      await expect(point('2026-11-21')).toHaveClass(/chart-hourly-carry/)
      await expect(point('2026-11-22')).toHaveClass(/chart-hourly-carry/)
      const readout = panel.locator('.history-readout')
      const previous = panel.getByRole('button', { name: 'Point précédent' })
      const next = panel.getByRole('button', { name: 'Point suivant' })
      await expect(readout).toContainText('22 nov. 2026')
      const friday = (await point('2026-11-20').locator('title').textContent())!.split(' · ')[1]
      await previous.click()
      await expect(readout).toContainText('21 nov. 2026')
      await expect(readout).toContainText('Marchés fermés')
      await expect(readout.locator('strong')).toHaveText(friday)
      await previous.click()
      await expect(readout).toContainText('20 nov. 2026')
      await expect(readout).not.toContainText('Marchés fermés')
      await next.click()
      await expect(readout).toContainText('21 nov. 2026')
      if (index >= 1) {
        await expect(point('2026-11-07').locator('title')).toContainText('dernière répartition connue')
        await expect(point('2026-11-08').locator('title')).toContainText('dernière répartition connue')
      }
    }
  }

  const selection = page.locator('section.table-panel', { has: page.getByRole('heading', { name: 'Composition et concentration' }) })
  for (const platform of ['', 'plateforme a', 'plateforme b']) {
    await selection.getByLabel(/^Plateforme/).selectOption(platform)
    for (const category of ['', 'stock', 'etf', 'crypto']) {
      await selection.getByLabel(/^Catégorie/).selectOption(category)
      const expected = [['stock', 'plateforme a'], ['etf', 'plateforme a'], ['crypto', 'plateforme b']]
        .filter(([type, account]) => (!category || type === category) && (!platform || account === platform)).length
      const counter = selection.locator('.metric').filter({ hasText: 'Actifs dans la sélection' })
      await expect(counter.locator('strong')).toHaveText(String(expected))
      await expect(panel.getByLabel('Catégorie historique')).toHaveValue('crypto')
      await expect(point('2026-11-21')).toHaveClass(/chart-hourly-carry/)
      await expect(point('2026-11-19')).toHaveCount(0)
      await expect(panel.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+$/)
      await expect(panel.locator('.chart-gap-bridge')).toHaveCount(0)
      await expect(point('2026-11-21').locator('title')).toContainText('Marchés fermés')
    }
  }
})

test('Analyses permet de lire chaque fermeture Tradegate de fin d’année à toutes les plages', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2027-01-04T21:00:00Z'))
  await page.addInitScript(() => localStorage.setItem('portefeuille.auto-refresh', 'off'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Ajoute ton premier investissement' })).toBeVisible()
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('portefeuille-local')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['positions', 'marks'], 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        const positions = tx.objectStore('positions')
        const marks = tx.objectStore('marks')
        const createdAt = Date.parse('2026-12-28T10:00:00Z')
        for (const [category, reference, listing] of [['etf', 'MANUAL:TEST-TGAT', 'TGAT:TEST'], ['crypto', 'MANUAL:TEST-COIN', undefined]] as const) {
          positions.put({ id: reference, category, reference, listing, name: reference, platform: 'Test',
            createdAt, quantity: '1', valuation: null, cost: { kind: 'exact', amount: '50' } })
          for (const [i, at] of [Date.parse('2026-12-30T13:00:00Z'), Date.parse('2027-01-04T20:00:00Z')].entries()) {
            marks.put({ id: reference + i, kind: 'market', target: category + '/' + reference,
              price: category === 'etf' ? '120' : i === 0 ? '80' : '120', at, sourceAt: at, source: 'Cours fictif' })
          }
        }
      })
    } finally { db.close() }
  })
  await page.goto('/#analytics')
  await page.reload()
  const panel = page.locator('section.chart-panel', { has: page.getByRole('heading', { name: 'Évolution de la répartition' }) })
  const range = panel.locator('.period-select select')
  const readout = panel.locator('.history-readout')
  const previous = panel.getByRole('button', { name: 'Point précédent' })
  const closures = ['3 janv. 2027', '2 janv. 2027', '1 janv. 2027', '31 déc. 2026']
  for (const value of ['7', '30', '183', '365', 'Infinity', '90']) {
    await range.selectOption(value)
    for (const [category, expected] of [['etf', '60%'], ['crypto', '40%'], ['stock', '0%']]) {
      await panel.getByLabel('Catégorie historique').selectOption(category)
      await expect(readout).toContainText('4 janv. 2027')
      for (const date of closures) {
        await previous.tap()
        await expect(readout).toContainText(date)
        await expect(readout).toContainText('Marchés fermés')
        await expect(readout.locator('strong')).toHaveText(expected)
      }
      await previous.tap()
      await expect(readout).toContainText('30 déc. 2026')
      await expect(readout).not.toContainText('Marchés fermés')
      await expect(panel.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+$/)
    }
  }
})
