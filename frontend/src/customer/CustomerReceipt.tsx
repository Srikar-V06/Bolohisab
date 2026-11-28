import { Volume2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Receipt, ReceiptStatus } from '../api'
import { Sheet } from '../components'
import LanguageSelect from '../localization/LanguageSelect'
import { interfaceLocales, readLanguage, saveLanguage } from '../localization/languages'
import { ReceiptPaper, receiptLink, useReceiptPlayback } from '../ReceiptContent'

const receiptStatuses = {
  AWAITING: 'receiptList.pending', GENERATED: 'receiptList.ready', SENT: 'receiptList.sent',
  CONFIRMED: 'receiptList.confirmed', DISPUTED: 'receiptList.disputed',
} as const satisfies Record<ReceiptStatus, string>

export function customerReceiptStatus(status: ReceiptStatus | 'PENDING' | 'RECORDED' | null) {
  if (status === 'PENDING') return 'portal.statusPending'
  if (status === 'RECORDED') return 'portal.statusRecorded'
  return status ? receiptStatuses[status] : 'portal.unavailable'
}

export default function CustomerReceipt({ item, close, responseOpened }: {
  item: Receipt; close: () => void; responseOpened: () => void
}) {
  const { t } = useTranslation()
  const [language, setLanguage] = useState(() => item.language ?? readLanguage('receipt'))
  const audio = useReceiptPlayback(item, language)
  const link = receiptLink(item, language)
  const responseLinks = link ? ['confirm', 'response-actions'].map(hash => {
    const url = new URL(link)
    url.hash = hash
    return url.href
  }) : undefined
  const canRespond = item.status === 'SENT' || item.status === 'GENERATED'
  return <Sheet title={t('receiptList.preview')} close={close}>
    <LanguageSelect label={t('receiptList.language')} locales={interfaceLocales} value={language}
      onChange={locale => { audio.stop(); setLanguage(locale); saveLanguage('receipt', locale) }} />
    <ReceiptPaper item={item} language={language} />
    <p className="status-chip">{t(customerReceiptStatus(item.status))}</p>
    <div className="sheet-actions receipt-actions">
      <button type="button" className="button button-secondary" onClick={audio.playing ? audio.stop : audio.listen}>
        <Volume2 size={17} aria-hidden="true" />{t(audio.playing ? 'receiptList.stop' : 'receiptList.listen')}
      </button>
      {canRespond && responseLinks && <>
        <a className="button button-primary" href={responseLinks[0]} target="_blank" rel="noopener noreferrer"
          onClick={responseOpened}>{t('portal.confirmTransaction')}</a>
        <a className="button button-secondary" href={responseLinks[1]} target="_blank" rel="noopener noreferrer"
          onClick={responseOpened}>{t('portal.reportDiscrepancy')}</a>
      </>}
    </div>
    {canRespond && !link && <p className="notice">{t('portal.receiptResponseUnavailable')}</p>}
    {canRespond && link && <p className="subtle">{t('portal.receiptResponseHint')}</p>}
    {audio.error && <p className="notice" role="status">{t(audio.error)}</p>}
  </Sheet>
}
