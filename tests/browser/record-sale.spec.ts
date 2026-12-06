import { expect, test } from '@playwright/test'

for (const width of [320, 1440]) {
  test(`vente partielle et totale depuis la bonne position à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/?demo=1#positions')
    await page.getByRole('button', { name: /^Bitcoin/ }).click()

    const sellB = page.getByRole('button', { name: 'Enregistrer une vente de Bitcoin sur Compte démo B' })
    await sellB.click()
    const form = page.getByRole('dialog', { name: 'Enregistrer une vente' })
    await expect(form.getByText('Bitcoin', { exact: true })).toBeVisible()
    await expect(form.getByText(/sans passer d’ordre/)).toBeVisible()
    const platform = form.getByLabel('Plateforme', { exact: true })
    await expect(platform).toHaveValue('Compte démo B')
    await expect(platform).not.toBeEditable()
    await expect(form.getByLabel('Actif déjà suivi')).toHaveCount(0)
    await expect(form.getByText('Quantité détenue actuellement : 0,021')).toBeVisible()
    const quantity = form.getByLabel('Quantité', { exact: true })
    const gross = form.getByLabel('Montant reçu avant frais')
    const save = form.getByRole('button', { name: 'Enregistrer la vente', exact: true })
    await gross.fill('320')
    await quantity.fill('0,022')
    await save.click()
    await expect(form.getByRole('alert')).toContainText('Quantité insuffisante')
    await quantity.fill('0,004')
    await save.click()
    await expect(form).toBeHidden()
    await expect(sellB.locator('../..').getByText('0,017 unité(s)', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Enregistrer une vente de Bitcoin sur Compte démo A' })).toBeVisible()

    await sellB.click()
    await form.getByRole('button', { name: 'Utiliser toute la quantité' }).click()
    await expect(quantity).toHaveValue('0.017')
    await gross.fill('960')
    await save.click()
    await expect(form).toBeHidden()
    await expect(sellB).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Enregistrer une vente de Bitcoin sur Compte démo A' })).toBeVisible()

    await page.getByRole('button', { name: 'Enregistrer une vente de Bitcoin sur Compte démo A' }).click()
    await form.getByRole('button', { name: 'Utiliser toute la quantité' }).click()
    await gross.fill('1900')
    await save.click()
    await expect(form).toBeHidden()
    await expect(page.getByRole('button', { name: /^Bitcoin/ })).toHaveCount(0)

    await page.goto('/?demo=1#journal')
    const sales = page.getByRole('listitem').filter({ hasText: 'Vente' }).filter({ hasText: 'Bitcoin' })
    await expect(sales.filter({ hasText: 'Compte démo B' })).toHaveCount(2)
    await expect(sales.filter({ hasText: 'Compte démo A' })).toHaveCount(1)
  })
}

test('affiche le brut et le net estimés sans renseigner le montant reçu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?demo=1#positions')
  await page.getByRole('button', { name: /^Bitcoin/ }).click()
  await page.getByRole('button', { name: 'Enregistrer une vente de Bitcoin sur Compte démo B' }).click()
  const form = page.getByRole('dialog', { name: 'Enregistrer une vente' })
  const estimate = form.getByRole('region', { name: 'Estimation de la vente' })
  const gross = form.getByLabel('Montant reçu avant frais')
  await expect(estimate.getByText(/Cours simulé/)).toBeVisible()
  await expect(estimate.getByText(/68[\s'’]055\.00\s+CHF/)).toBeVisible()
  await expect(gross).toBeEmpty()

  await form.getByLabel('Quantité', { exact: true }).fill('0,004')
  await form.getByLabel('Frais payés').fill('2')
  await expect(estimate.getByText('272.22 CHF', { exact: true })).toBeVisible()
  await expect(estimate.getByText('270.22 CHF', { exact: true })).toBeVisible()
  await expect(gross).toBeEmpty()

  await gross.fill('300')
  await form.getByLabel('Devise de l’opération').selectOption('EUR')
  await expect(estimate.getByText('294.00 EUR', { exact: true })).toBeVisible()
  await expect(estimate.getByText('292.00 EUR', { exact: true })).toBeVisible()
  await expect(gross).toHaveValue('300')
})

test('une vente manuelle reste disponible lorsqu’aucun cours n’est connu', async ({ page }) => {
  await page.goto('/#data/backup')
  const backup = { format: 'portefeuille-local', version: 1, operations: [], marks: [], platforms: ['Plateforme QA'],
    positions: [{ id: 'manual-price-test', category: 'etf', reference: 'MANUAL:TEST', name: 'ETF test sans cours',
      platform: 'Plateforme QA', quantity: '2', createdAt: 1700000000000, initialValue: '200',
      valuation: null, cost: { kind: 'exact', amount: '200' } }] }
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('button', { name: 'Restaurer le fichier' }).click()
  await expect(page.getByText('Portefeuille restauré.', { exact: true })).toBeVisible()
  await page.goto('/#positions')
  await page.getByRole('button', { name: /^ETF test sans cours/ }).click()
  await page.getByRole('button', { name: 'Enregistrer une vente de ETF test sans cours sur Plateforme QA' }).click()
  const form = page.getByRole('dialog', { name: 'Enregistrer une vente' })
  await expect(form.getByText('Aucun cours de marché disponible pour cet actif.')).toBeVisible()
  await form.getByLabel('Quantité', { exact: true }).fill('1')
  await form.getByLabel('Montant reçu avant frais').fill('90')
  await form.getByRole('button', { name: 'Enregistrer la vente', exact: true }).click()
  await expect(form).toBeHidden()
})
