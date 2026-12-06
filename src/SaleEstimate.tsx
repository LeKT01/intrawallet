import { Decimal } from 'decimal.js'
import type { AssetInput } from './AssetPicker'
import type { Currency } from './currency'
import { compareMarketMarks, hasUnknownQuoteTime, isMarketMark, quoteTarget, type Mark } from './ledger'
import { money, parseAmount, unitPrice } from './portfolio'
import { instrumentCode, quoteIsStale, quoteTiming } from './quotes'
import { timestamp } from './ui'

export type CachedRate = (code: string) => Decimal | null

function positiveDecimal(value: string | null | undefined) {
  if (!value) return null
  try {
    const number = new Decimal(value)
    return number.isFinite() && number.gt(0) ? number : null
  } catch {
    return null
  }
}

function lastQuote(asset: AssetInput, marks: Mark[]) {
  const target = quoteTarget(asset)
  const instrument = instrumentCode(asset)
  const now = Date.now()
  return marks.reduce<Mark | undefined>((latest, mark) => {
    if (mark.target !== target || !Number.isFinite(mark.sourceAt) || mark.sourceAt < 0 || mark.sourceAt > now
      || !positiveDecimal(mark.price) || !isMarketMark(mark)
      || (instrument && mark.instrument !== instrument && mark.source !== 'Cours simulé')) return latest
    return !latest || compareMarketMarks(mark, latest) >= 0 ? mark : latest
  }, undefined)
}

function priceInCurrency(mark: Mark, currency: Currency, rateToCHF?: CachedRate) {
  const nativePrice = positiveDecimal(mark.originalPrice)
  if (nativePrice && mark.currency === currency) return nativePrice
  const originRate = mark.currency === 'CHF' ? new Decimal(1) : mark.currency ? rateToCHF?.(mark.currency) : null
  const inCHF = nativePrice && originRate ? nativePrice.times(originRate) : positiveDecimal(mark.price)
  const targetRate = currency === 'CHF' ? new Decimal(1) : rateToCHF?.(currency)
  return inCHF && targetRate ? inCHF.div(targetRate) : null
}

export default function SaleEstimate({ asset, marks, currency, quantity, fee, rateToCHF }: {
  asset: AssetInput
  marks: Mark[]
  currency: Currency
  quantity: string
  fee: string
  rateToCHF?: CachedRate
}) {
  const mark = lastQuote(asset, marks)
  const price = mark ? priceInCurrency(mark, currency, rateToCHF) : null
  const units = parseAmount(quantity)
  const costs = parseAmount(fee.trim() || '0')
  const gross = units?.gt(0) && price ? units.times(price) : null
  const net = gross !== null && costs?.gte(0) ? gross.minus(costs) : null

  return <section className="estimate sale-estimate" aria-label="Estimation de la vente">
    <h3>Estimation au dernier cours connu</h3>
    <div aria-live="polite" className="sale-estimate-values">
      {!mark ? <p className="hint">Aucun cours de marché disponible pour cet actif.</p>
        : !price ? <p className="hint">Conversion en {currency} indisponible pour cette estimation.</p>
          : <dl>
            <div><dt>Cours unitaire</dt><dd>{unitPrice(price, currency)}</dd></div>
            <div><dt>Brut estimé</dt><dd>{gross === null ? '—' : money(gross, 2, currency)}</dd></div>
            <div><dt>Net estimé après frais</dt><dd>{net === null ? '—' : money(net, 2, currency)}</dd></div>
          </dl>}
    </div>
    {mark && <p className="hint">
      {mark.source === 'Cours simulé' ? 'Cours simulé' : <>{quoteIsStale(mark) && !hasUnknownQuoteTime(mark) && 'Cours ancien · '}
        {mark.source} · {quoteTiming(mark)}</>}
      {!hasUnknownQuoteTime(mark) ? ' · ' + timestamp.format(mark.sourceAt)
        : mark.receivedAt && Number.isFinite(mark.receivedAt) ? ' · Reçu le ' + timestamp.format(mark.receivedAt) : ''}
    </p>}
    <p className="hint">Estimation indicative. Saisis le montant réellement reçu avant frais sur ton relevé.</p>
  </section>
}
