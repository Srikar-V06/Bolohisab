import { ArrowLeft, ChevronRight, ReceiptText } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loading, LoadError, useLoad } from '../components'
import { money, receiptDate } from '../format'
import type { Locale } from '../localization/languages'
import CustomerReceipt, { customerReceiptStatus } from './CustomerReceipt'
import { customerApi } from './customerApi'
import type { StoreId } from './customerApi'
import { useCustomerLedger } from './useCustomerLedger'

export interface StoreSelection {
  id: StoreId
  receiptId?: number
}

export default function StoreDetail({ selection, language, back }: {
  selection: StoreSelection; language: Locale; back: () => void
}) {
  const { t } = useTranslation()
  const id = selection.id
  const store = useLoad(useCallback(signal => customerApi.store(id, signal), [id]))
  const receipts = useLoad(useCallback(signal => customerApi.receipts(id, signal), [id]))
  const ledger = useCustomerLedger(id)
  const [receipt, setReceipt] = useState<{ receiptId?: number; entryId?: number }>()
  const [refreshOnReturn, setRefreshOnReturn] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const intent = receipt ?? selection
  const selectedReceipt = receipts.data?.find(item =>
    ('entryId' in intent && item.entry_id === intent.entryId)
    || (intent.receiptId != null && item.receipt_id === intent.receiptId))
  const pendingReceipt = intent.receiptId != null || ('entryId' in intent && intent.entryId != null)

  useEffect(() => {
    if (selection.receiptId === undefined) heading.current?.focus({ preventScroll: true })
  }, [selection.receiptId])

  const reloadReceipts = receipts.retry
  useEffect(() => {
    if (!refreshOnReturn) return
    const refresh = () => {
      setRefreshOnReturn(false)
      reloadReceipts()
    }
    window.addEventListener('focus', refresh, { once: true })
    return () => window.removeEventListener('focus', refresh)
  }, [refreshOnReturn, reloadReceipts])

  return <section className="portal-detail" aria-labelledby="store-heading">
    <button className="button button-secondary portal-back" type="button" onClick={back}>
      <ArrowLeft size={17} aria-hidden="true" />{t('portal.backToStores')}
    </button>
    <h2 id="store-heading" ref={heading} tabIndex={-1}>{store.data?.store_name ?? t('portal.storeDetails')}</h2>
    {store.error ? <LoadError error={store.error} retry={store.retry} /> : !store.data
      ? <Loading rows={2} text={t('portal.loadingStore')} /> : <>
        <div className="portal-store-summary">
          <div><strong>{store.data.store_identity}</strong>
            {store.data.address && <p>{store.data.address}</p>}
            {store.data.phone_number && <p>{store.data.phone_number}</p>}
          </div>
          <div><span className="subtle">{t('portal.outstanding')}</span>
            <strong className="portal-money">{money(store.data.outstanding_balance_paise)}</strong>
          </div>
        </div>
        <section className="portal-detail-section" aria-labelledby="store-history">
          <h3 id="store-history">{t('customerList.history')}</h3>
          {!ledger.page && ledger.loading && <Loading rows={5} text={t('portal.loadingTransactions')} />}
          {ledger.page?.items.length === 0 && <p className="notice">{t('auth.noEntries')}</p>}
          {!!ledger.page?.items.length && <ul className="portal-history">
            {ledger.page.items.map(entry => {
              const available = entry.receipt_id != null || receipts.data?.some(item => item.entry_id === entry.id)
              return <li key={entry.id}>
                <div>
                  <strong>{t(`entry.type.${entry.type}`)}</strong>
                  <time dateTime={entry.created_at}>{receiptDate(entry.created_at, language)}</time>
                  <span className="subtle">{t('portal.paymentMethod')}{' · '}{entry.payment_method
                    ? t(`portal.payment.${entry.payment_method}`) : t('portal.unavailable')}</span>
                </div>
                <div><strong>{money(entry.amount_paise)}</strong>
                  <span className="subtle">{t(customerReceiptStatus(entry.status))}</span>
                  <button type="button" className="button button-secondary portal-receipt-action"
                    onClick={() => setReceipt({ entryId: entry.id, receiptId: entry.receipt_id ?? undefined })}>
                    {t(available ? 'portal.openReceipt' : 'portal.transactionDetails')}
                  </button>
                </div>
                {receipt?.entryId === entry.id && !selectedReceipt && <div className="portal-transaction-summary">
                  <span>{t('receiptList.balance')}</span><strong>{money(entry.balance_after_paise)}</strong>
                  {!receipts.error && receipts.data && <p className="subtle">{t('portal.receiptUnavailable')}</p>}
                </div>}
              </li>
            })}
          </ul>}
          {ledger.error ? <LoadError error={ledger.error} retry={ledger.loadMore} />
            : ledger.page?.has_more ? <button type="button" className="button button-secondary" onClick={ledger.loadMore} disabled={ledger.loading}>
              {t(ledger.loading ? 'portal.loadingTransactions' : 'customerList.loadMore')}
            </button> : !!ledger.page?.items.length && <p className="subtle" role="status">{t('customerList.historyEnd')}</p>}
        </section>
        <section className="portal-detail-section" aria-labelledby="store-receipts">
          <h3 id="store-receipts">{t('portal.availableReceipts')}</h3>
          {receipts.error ? <LoadError error={receipts.error} retry={receipts.retry} /> : !receipts.data
            ? <Loading rows={2} text={t('portal.loadingReceipts')} /> : receipts.data.length === 0
              ? <p className="notice">{t('portal.noStoreReceipts')}</p> : <ul className="portal-receipts">
                {receipts.data.map(item => <li key={item.entry_id}>
                  <button type="button" className="portal-list-button"
                    onClick={() => setReceipt({ entryId: item.entry_id })}>
                    <ReceiptText size={20} aria-hidden="true" /><span>
                      <strong>{t('portal.receiptNumber', { id: item.receipt_id ?? item.entry_id })}</strong>
                      <time dateTime={item.created_at}>{receiptDate(item.created_at, language)}</time>
                    </span><strong>{money(item.amount_paise)}</strong><ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>)}
              </ul>}
          {pendingReceipt && receipts.data && !selectedReceipt && !receipt?.entryId &&
            <p role="status" className="notice">{t('portal.receiptUnavailable')}</p>}
        </section>
      </>}
    {selectedReceipt && store.data && <CustomerReceipt key={selectedReceipt.entry_id} item={selectedReceipt}
      close={() => setReceipt({})} responseOpened={() => setRefreshOnReturn(true)} />}
  </section>
}
