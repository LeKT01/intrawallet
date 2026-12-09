import { expect, test, type Page } from '@playwright/test'

const now = Date.parse('2026-12-09T14:00:00Z')
const assets = [
  { category: 'crypto', reference: 'BTC', name: 'Bitcoin test', currency: 'CHF', originalPrice: '100', timing: 'reported' },
  { category: 'stock', reference: 'XNAS:AAPL', name: 'Action test', currency: 'USD', originalPrice: '125', timing: 'close' },
  { category: 'etf', reference: 'XETR:TEST', name: 'ETF test', currency: 'EUR', originalPrice: '110', timing: 'reported' },
]

async function preparePortfolio(page: Page, withFx: boolean) {
  await page.clock.setFixedTime(now)
  await page.route('**/api/**', route => route.abort())
  await page.addInitScript(({ withFx, now }) => {
    localStorage.setItem('portefeuille.auto-refresh', 'off')
    if (withFx) localStorage.setItem('portefeuille.reference-fx-ecb', JSON.stringify({
      from: '2020-01-01', checkedAt: now,
      rates: [{ date: '2026-12-09', quote: 'EUR', rate: '1.1' }, { date: '2026-12-09', quote: 'USD', rate: '1.25' }],
    }))
  }, { withFx, now })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Ajoute ton premier investissement' })).toBeVisible()
  await page.evaluate(async ({ assets, now }) => {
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
        for (const { category, reference, name, currency, originalPrice, timing } of assets) {
          const listing = category === 'crypto' ? undefined : reference
          tx.objectStore('positions').put({ id: reference, category, reference, listing, name, platform: 'Test',
            createdAt: now - 10 * 86_400_000, quantity: '1', valuation: null, cost: { kind: 'exact', amount: '50' } })
          const at = now - (timing === 'close' ? 5 * 86_400_000 : 60_000)
          tx.objectStore('marks').put({ id: reference, kind: 'market', target: category + '/' + reference,
            listing, instrument: reference, price: '100', currency, originalPrice, at, sourceAt: at, source: 'Cotation test', timing })
        }
      })
    } finally { db.close() }
  }, { assets, now })
  await page.goto('/#positions')
  await page.reload()
}

test('la fiche suit la devise choisie pour BTC, action et ETF, indépendamment du cours d’origine', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await preparePortfolio(page, true)
  for (const asset of assets) {
    await page.getByRole('button', { name: new RegExp('^' + asset.name) }).click()
    const hero = page.locator('.asset-detail-price')
    await expect(hero).toContainText('Dernier cours de marché')
    await expect(hero).toContainText(asset.timing === 'close'
      ? 'Cours ancien · Dernière clôture disponible' : 'Dernier cours reçu · délai variable')
    await expect(hero).toContainText('Cotation test')
    for (const [code, price] of [['CHF', '100'], ['EUR', '110'], ['USD', '125']]) {
      await page.getByLabel('Devise d’affichage').selectOption(code)
      await expect(hero.locator(':scope > strong')).toHaveText(new RegExp(`^${price}\\.00\\s+${code}$`))
      if (code !== asset.currency) await expect(hero).toContainText(new RegExp(`Cours d’origine · ${asset.originalPrice}\\.00\\s+${asset.currency}`))
      else await expect(hero).not.toContainText('Cours d’origine')
    }
    await page.locator('.detail-actions').getByRole('button', { name: 'Portefeuille' }).click()
  }
})

test('taux manquant : le cours CHF de Bitcoin reste secondaire, jamais affiché comme le cours en USD', async ({ page }) => {
  await preparePortfolio(page, false)
  await page.getByRole('button', { name: /^Bitcoin test/ }).click()
  await page.getByLabel('Devise d’affichage').selectOption('USD')
  const hero = page.locator('.asset-detail-price')
  await expect(hero.locator(':scope > strong')).toHaveText('Indisponible')
  await expect(hero).toContainText('Taux de change vers USD indisponible.')
  await expect(hero).toContainText(/Cours d’origine · 100\.00\s+CHF/)
  await expect(hero).toContainText('Cotation test')
})

test('le cours natif sélectionné reste disponible même sans taux de change', async ({ page }) => {
  await preparePortfolio(page, false)
  await page.getByRole('button', { name: /^ETF test/ }).click()
  await page.getByLabel('Devise d’affichage').selectOption('EUR')
  const hero = page.locator('.asset-detail-price')
  await expect(hero.locator(':scope > strong')).toHaveText(/^110[.]00\s+EUR$/)
  await expect(hero).not.toContainText('Taux de change')
  await expect(hero).not.toContainText('Cours d’origine')
})
