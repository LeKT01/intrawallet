import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('Espace affiche la version du build depuis package.json', async ({ page }) => {
  const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
  await page.goto('/#space')
  await page.getByRole('link', { name: /Installation Installer IntraWallet/ }).click()
  const install = page.locator('#installation')
  await expect(install.getByRole('heading', { name: 'Installer IntraWallet' })).toBeVisible()
  await expect(install.getByText('Version ' + version, { exact: true })).toBeVisible()
})
