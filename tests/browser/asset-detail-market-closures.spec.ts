import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('le détail du portefeuille garde chaque jour fermé sélectionnable sans créer de cours', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-03T16:00:00Z'))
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
        for (const [category, reference, name, dates] of [
          ['etf', 'TGAT:VUSA', 'Vanguard S&P 500 test', ['2026-12-07', '2026-12-16', '2026-12-28', '2026-12-30']],
          ['stock', 'XNYS:TEST', 'Action test', ['2026-12-28', '2026-12-30', '2026-12-31']],
          ['crypto', 'MANUAL:TEST', 'Crypto test', ['2026-12-30', '2027-01-02', '2027-01-03']],
        ] as const) {
          tx.objectStore('positions').put({ id: reference, category, reference, listing: category === 'crypto' ? undefined : reference,
            name, platform: 'Test', createdAt: Date.parse(dates[0] + 'T10:00:00Z'), quantity: '1', valuation: null,
            cost: { kind: 'exact', amount: '50' } })
          for (const [i, date] of dates.entries()) {
            const at = Date.parse(date + 'T14:00:00Z')
            tx.objectStore('marks').put({ id: reference + i, kind: 'market', target: category + '/' + reference,
              price: String(100 + i), at, sourceAt: at, source: 'Cours de test', timing: 'reported' })
          }
        }
      })
    } finally { db.close() }
  })

  await page.goto('/#positions')
  await page.reload()
  for (const [asset, anchor] of [['Vanguard S&P 500 test', '30 déc. 2026'], ['Action test', '31 déc. 2026']]) {
    await page.goto('/#positions')
    await page.getByRole('button', { name: new RegExp('^' + asset) }).tap()
    const chart = page.locator('.asset-history')
    const range = chart.locator('.period-select select')
    const readout = chart.locator('.history-readout')
    const point = (date: string) => chart.locator('circle').filter({
      has: page.locator('title', { hasText: new RegExp('^' + date.replaceAll('.', '\\.') + ' · ') }),
    })
    for (const period of ['7', '30', '90', '183', '365', 'Infinity']) {
      await range.selectOption(period)
      const observed = (await point(anchor).locator('title').textContent())!.split(' · ')[1]
      const next = chart.getByRole('button', { name: 'Point suivant' })
      await point(anchor).tap()
      await expect(readout).not.toContainText('Marché fermé')
      for (const date of [...(asset === 'Vanguard S&P 500 test' ? ['31 déc. 2026'] : []), '1 janv. 2027', '2 janv. 2027', '3 janv. 2027']) {
        await next.tap()
        await expect(readout).toContainText(date)
        await expect(readout).toContainText('Marché fermé')
        await expect(readout.locator('strong')).toHaveText(observed)
      }
      await expect(point('29 déc. 2026').locator('title')).toContainText('Aucun nouveau relevé')
      await expect(point('29 déc. 2026').locator('title')).toContainText('Dernier prix disponible du 28 déc. 2026')
      await expect(point('29 déc. 2026')).toHaveAttribute('cy', (await point('28 déc. 2026').getAttribute('cy'))!)
      if (asset === 'Vanguard S&P 500 test' && period !== '7') {
        await expect(point('16 déc. 2026')).toHaveCount(1)
        await expect(point('17 déc. 2026').locator('title')).toContainText('Dernier prix disponible du 16 déc. 2026')
        await expect(point('24 déc. 2026').locator('title')).toContainText('Marché fermé')
      }
      // Missing days keep a horizontal level until the next known price, not an interpolated price.
      await expect(chart.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+ H[^M]+ V[^M]+$/)
      await chart.locator('.daily-table summary').tap()
      await expect(chart.getByRole('row').filter({ hasText: '29 déc. 2026' })).toContainText('Dernier prix connu')
      await chart.locator('.daily-table summary').tap()
    }
    await range.selectOption('1')
    await expect(chart.locator('circle')).toHaveCount(24)
    await expect(readout).toContainText('Marché fermé')
    await expect(chart.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+$/)
    await page.locator('.detail-actions').getByRole('button', { name: 'Portefeuille' }).tap()
  }
  await page.getByRole('button', { name: /^Crypto test/ }).tap()
  const chart = page.locator('.asset-history')
  await expect(chart.locator('circle')).toHaveCount(5)
  await expect(chart.locator('.chart-line')).toHaveAttribute('d', /^M[^M]+ H[^M]+ V[^M]+$/)
  await expect(chart.locator('circle').filter({ has: page.locator('title', { hasText: /^1 janv\. 2027 · .*Aucun nouveau relevé/ }) })).toHaveCount(1)
  await expect(chart.locator('.history-readout')).not.toContainText('Marché fermé')
  await expect(chart.locator('circle').filter({ has: page.locator('title', { hasText: /^2 janv\. 2027 · / }) })).toHaveCount(1)
})
