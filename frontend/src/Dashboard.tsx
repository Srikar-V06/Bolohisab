import { ChevronRight, MessageCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from './api'
import { initials, money } from './format'
import type { Locale } from './localization/languages'

const DAY = 86_400_000

function daysSince(value: string | null, now: number) {
  return value ? Math.max(0, Math.floor((now - Date.parse(value)) / DAY)) : 0
}

export default function Dashboard({ customers, language, children }: {
  customers: Customer[]; language: Locale; children: ReactNode
}) {
  const { t } = useTranslation()
  const now = Date.now()
  const owing = customers.filter(({ balance_paise }) => balance_paise > 0)
  const top = owing.slice().sort((a, b) => b.balance_paise - a.balance_paise).slice(0, 8)
  const ask = owing.slice()
    .sort((a, b) => daysSince(b.last_transaction_at, now) - daysSince(a.last_transaction_at, now) || b.balance_paise - a.balance_paise)
    .slice(0, 3)

  return (
    <div className="dashboard">
      {children}

      {top.length > 0 && <section className="dash-section">
        <header className="dash-heading">
          <h2>{t('home.topDues')}</h2>
          <a href="#customers">{t('home.seeAll')}<ChevronRight size={15} aria-hidden="true" /></a>
        </header>
        <ul className="people-strip">
          {top.map((row) => (
            <li key={row.id}><a href="#customers">
              <span className="people-avatar" aria-hidden="true">{initials(row.name, language)}</span>
              <span className="people-name">{row.name.split(/\s+/)[0]}</span>
              <strong className="red">{money(row.balance_paise)}</strong>
            </a></li>
          ))}
        </ul>
      </section>}

      {ask.length > 0 && <section className="dash-section">
        <h2>{t('home.askToday')}</h2>
        <ul className="ask-list card">
          {ask.map((row) => {
            const days = daysSince(row.last_transaction_at, now)
            const message = t('home.remindText', { name: row.name, amount: money(row.balance_paise) })
            return (
              <li key={row.id}>
                <span className="customer-initial bg-surface" aria-hidden="true">{initials(row.name, language)}</span>
                <span className="list-copy">
                  <strong>{row.name}</strong>
                  <span className={days > 30 ? 'status-chip overdue' : 'status-chip amber'}>{days ? t('home.daysSince', { count: days }) : t('home.lastToday')}</span>
                </span>
                <span className="ask-actions">
                  <strong className="red">{money(row.balance_paise)}</strong>
                  <a className="remind-pill" target="_blank" rel="noreferrer"
                    href={'https://wa.me/?text=' + encodeURIComponent(message)}
                    aria-label={t('home.remindLabel', { name: row.name })}>
                    <MessageCircle size={14} aria-hidden="true" />{t('home.remind')}
                  </a>
                </span>
              </li>
            )
          })}
        </ul>
      </section>}
    </div>
  )
}
