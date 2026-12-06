import { createHash } from 'node:crypto'

const connectionOrigins = [
  'https://api.coingecko.com',
  'https://api.frankfurter.dev',
  'https://api.github.com',
  'https://eodhd.com',
  'https://finnhub.io',
  'https://intrawallet.nova-studios.ch',
]

export function withContentSecurityPolicy(html, relayValue) {
  const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attributes]) => !/\bsrc\s*=/i.test(attributes))
    .map(([, , code]) => "'sha256-" + createHash('sha256').update(code).digest('base64') + "'")
  const connect = new Set(["'self'", ...connectionOrigins])
  if (relayValue?.trim()) {
    const relay = new URL(relayValue.trim())
    if (relay.protocol !== 'https:' || relay.username || relay.password) {
      throw new Error('Le relais de cotations doit utiliser une origine HTTPS sans identifiants.')
    }
    connect.add(relay.origin)
  }
  const directives = [
    "default-src 'self'",
    "script-src 'self' " + inlineScripts.join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    'connect-src ' + [...connect].join(' '),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ]
  const marker = '<meta charset="UTF-8" />'
  if (!html.includes(marker) || html.includes('Content-Security-Policy')) throw new Error('En-tête HTML inattendu.')
  return html.replace(marker, marker + '\n    <meta http-equiv="Content-Security-Policy" content="' + directives.join('; ') + '">')
}
