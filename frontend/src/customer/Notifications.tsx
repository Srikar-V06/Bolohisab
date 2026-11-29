import { Bell, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Loading, LoadError, Sheet } from '../components'
import { money, receiptDate } from '../format'
import type { Locale } from '../localization/languages'
import type { CustomerNotification } from './customerApi'
import { useNotifications } from './useNotifications'

export function NotificationBell({ unread, open }: { unread: number; open: () => void }) {
  const { t } = useTranslation()
  return <button type="button" className="icon-button portal-bell" aria-haspopup="dialog"
    aria-label={unread ? t('portal.notificationCount', { count: unread }) : t('portal.notifications')} onClick={open}>
    <Bell size={20} aria-hidden="true" />
    {unread > 0 && <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
  </button>
}

export default function Notifications({ model, language, close, openReceipt }: {
  model: ReturnType<typeof useNotifications>; language: Locale; close: () => void
  openReceipt: (note: CustomerNotification) => void
}) {
  const { t } = useTranslation()
  return <Sheet title={t('portal.notifications')} close={close}>
    <div className="portal-actions">
      <button type="button" className="button button-secondary" disabled={model.busy || model.unread === 0}
        onClick={() => void model.markRead()}>{t('portal.markAllRead')}</button>
      {model.permission === 'default' && <button type="button" className="button button-secondary"
        onClick={() => void model.enableBrowser()}>{t('portal.enableBrowser')}</button>}
    </div>
    {model.permission === 'granted' && <p className="subtle">{t('portal.browserEnabled')}</p>}
    {model.permission === 'denied' && <p className="subtle">{t('portal.browserDenied')}</p>}
    {model.permission === 'unsupported' && <p className="subtle">{t('portal.browserUnsupported')}</p>}
    {model.writeError && <p className="notice notice-error" role="alert">{t('portal.markReadError')}</p>}
    {!!model.error && <LoadError error={model.error} retry={() => void model.refresh()} />}
    {!model.items && !model.error && <Loading rows={3} text={t('portal.loadingNotifications')} />}
    {model.items?.length === 0 && <p className="notice">{t('portal.noNotifications')}</p>}
    {!!model.items?.length && <ul className="portal-notifications">
      {model.items.map(note => <li key={note.id}>
        <button type="button" disabled={model.busy} className="portal-notification" data-unread={!note.read_at}
          onClick={() => void (async () => {
            if (note.read_at || await model.markRead(note.id)) openReceipt(note)
          })()}>
          <span><strong>{note.store_name}</strong>
            <time dateTime={note.created_at}>{receiptDate(note.created_at, language)}</time>
            <span>{t('portal.notificationMessage', {
              store: note.store_name, amount: money(note.amount_paise),
            })}</span>
          </span>
          <span><strong>{money(note.amount_paise)}</strong><span className="subtle">
            {t(note.read_at ? 'portal.read' : 'portal.unread')}</span><ChevronRight size={16} aria-hidden="true" /></span>
        </button>
      </li>)}
    </ul>}
    {model.hasMore && <button type="button" className="button button-secondary" disabled={model.busy || model.loadingMore}
      onClick={() => void model.loadMore()}>{t(model.loadingMore ? 'common.loading' : 'customerList.loadMore')}</button>}
  </Sheet>
}
