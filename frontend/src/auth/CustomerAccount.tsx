import { BookOpenText, ChevronRight, Store } from 'lucide-react'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Account } from '../api'
import { LoadError, Loading, useLoad } from '../components'
import { money, receiptDate } from '../format'
import { AuthLanguage, useInterfaceLanguage } from './AuthFrame'
import { customerApi } from '../customer/customerApi'
import Notifications, { NotificationBell } from '../customer/Notifications'
import StoreDetail from '../customer/StoreDetail'
import type { StoreSelection } from '../customer/StoreDetail'
import { useNotifications } from '../customer/useNotifications'
import '../customer/customer.css'

export default function CustomerAccount({ account, actions, invitation }: {
  account: Account; actions: ReactNode; invitation?: ReactNode
}) {
  const { t } = useTranslation()
  const language = useInterfaceLanguage()
  const stores = useLoad(customerApi.stores)
  const [selection, setSelection] = useState<StoreSelection>()
  const [showNotifications, setShowNotifications] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [navigation, setNavigation] = useState(0)
  const notifications = useNotifications({ language, storesChanged: stores.retry })

  useEffect(() => {
    document.documentElement.lang = language
    document.title = t('portal.myStores') + ' · ' + t('screens.brand')
  }, [language, t])

  function openStore(next: StoreSelection) {
    setSelection(next)
    setNavigation(value => value + 1)
    window.scrollTo({ top: 0 })
  }

  const back = useCallback(() => {
    setSelection(undefined)
    requestAnimationFrame(() => {
      const control = trigger.current
      if (control?.isConnected) control.focus()
      else document.getElementById('portal-title')?.focus()
    })
  }, [])

  function openNotifications() {
    setShowNotifications(true)
    void notifications.refresh()
  }

  return <div className="portal-shell">
    <aside className="portal-sidebar" aria-label={t('app.navigation')}>
      <div className="brand"><span className="brand-mark"><BookOpenText size={20} aria-hidden="true" /></span>
        <strong className="brand-name">{t('screens.brand')}</strong>
      </div>
      <button type="button" className="button button-primary" onClick={back}>
        <Store size={19} aria-hidden="true" />{t('portal.myStores')}
      </button>
    </aside>
    <main className="portal-main">
      <header className="portal-header">
        <div><h1 id="portal-title" tabIndex={-1}>{t('portal.myStores')}</h1><p>{account.full_name}</p></div>
        <div className="portal-controls"><NotificationBell unread={notifications.unread} open={openNotifications} />
          <AuthLanguage />{actions}
        </div>
      </header>
      {invitation}
      <div className="portal-layout" data-detail={Boolean(selection)}>
        <section className="portal-stores" aria-label={t('portal.myStores')}>
          {!!stores.error && <LoadError error={stores.error} retry={stores.retry} />}
          {!stores.data && !stores.error && <Loading rows={3} text={t('portal.loadingStores')} />}
          {stores.data?.length === 0 && <div className="portal-empty">
            <Store size={24} aria-hidden="true" />
            <h2>{t('portal.noStores')}</h2><p>{t('portal.noStoresDetail')}</p>
          </div>}
          {!!stores.data?.length && <ul className="portal-store-grid">{stores.data.map(store => (
            <li key={store.store_id}>
              <button type="button" className="portal-store-card" aria-current={selection?.id === store.store_id || undefined}
                onClick={event => { trigger.current = event.currentTarget; openStore({ id: store.store_id }) }}>
                <span className="portal-store-card-head">
                  <span className="portal-store-icon"><Store size={19} aria-hidden="true" /></span>
                  <span><strong>{store.store_name}</strong><span className="subtle">{t('auth.storeNumber', { id: store.store_id })}</span></span>
                  <ChevronRight className="portal-chevron" size={18} aria-hidden="true" />
                </span>
                <span className="portal-store-card-balance">
                  <span className="subtle">{t('portal.outstanding')}</span>
                  <strong className="portal-money">{money(store.outstanding_balance_paise)}</strong>
                </span>
                <span className="portal-store-card-meta">
                  <span className="subtle">{t('portal.lastTransaction')}{' · '}{store.last_transaction_at
                    ? <time dateTime={store.last_transaction_at}>{receiptDate(store.last_transaction_at, language)}</time>
                    : t('portal.unavailable')}</span>
                  <span className="portal-unread" data-active={store.unread_notification_count > 0}>
                    {t('portal.unreadReceipts', { count: store.unread_notification_count })}
                  </span>
                </span>
              </button>
            </li>
          ))}</ul>}
        </section>
        {selection && <StoreDetail key={navigation} selection={selection} language={language} back={back} />}
      </div>
    </main>
    {showNotifications && <Notifications model={notifications} language={language}
      close={() => setShowNotifications(false)} openReceipt={note => {
        trigger.current = null
        setShowNotifications(false)
        stores.retry()
        openStore({ id: note.store_id, receiptId: note.receipt_id })
      }} />}
  </div>
}
