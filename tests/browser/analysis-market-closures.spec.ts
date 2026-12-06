import { expect, test } from '@playwright/test'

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
})
