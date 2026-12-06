import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { withContentSecurityPolicy } from '../scripts/content-security.mjs'

const html = '<!doctype html><meta charset="UTF-8" /><script>document.title = "IntraWallet"</script><script src="./app.js"></script>'
test('CSP comes before scripts and only allows the known inline script', () => {
  const secured = withContentSecurityPolicy(html, 'https://quotes.example.com/same-origin')
  const hash = createHash('sha256').update('document.title = "IntraWallet"').digest('base64')
  assert.ok(secured.includes("script-src 'self' 'sha256-" + hash + "';"))
  assert.ok(!/script-src[^;]+unsafe-inline/.test(secured))
  assert.ok(secured.includes('https://quotes.example.com;'))
  assert.ok(!secured.includes('/same-origin'))
  assert.ok(secured.indexOf('Content-Security-Policy') < secured.indexOf('<script>'))
})

test('CSP rejects insecure or authenticated relay origins', () => {
  assert.throws(() => withContentSecurityPolicy(html, 'http://quotes.example.com'))
  assert.throws(() => withContentSecurityPolicy(html, 'https://username:password@quotes.example.com'))
})
