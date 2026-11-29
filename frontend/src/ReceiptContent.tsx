import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Receipt } from './api'
import { money, receiptDate, transactionLabel } from './format'
import type { Locale } from './localization/languages'
import { createUtterance } from './voice/browserSpeech'

function receiptFields(t: TFunction, item: Receipt) {
  return [
    [t('receiptList.customer'), item.customer_name],
    [t('receiptList.details'), transactionLabel(t, item.type, item.payment_method)],
    [t('receiptList.amount'), money(item.amount_paise)],
    [t('receiptList.balance'), money(item.balance_after_paise)],
  ]
}

export function receiptLink(item: Receipt, language: Locale) {
  const path = item.share_url || (item.share_token && '/api/receipts/share/' + encodeURIComponent(item.share_token))
  if (!path) return undefined
  try {
    const url = new URL(path, window.location.origin)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    url.searchParams.set('language', language)
    return url
  } catch { return undefined }
}

export function ReceiptPaper({ item, language }: { item: Receipt; language: Locale }) {
  const { i18n } = useTranslation()
  const t = i18n.getFixedT(language)
  return <article className="receipt-paper" lang={language}>
    <header>
      <h3>{item.shop_name}</h3>
      <p>{t('receiptList.id')} #{item.entry_id}</p>
      <time dateTime={item.created_at}>{receiptDate(item.created_at, language)}</time>
    </header>
    <dl>{receiptFields(t, item).map(([label, value], index) =>
      <div className={['info-row', 'info-row', 'info-row receipt-face-amount', 'info-row receipt-balance'][index]} key={label}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>,
    )}</dl>
  </article>
}

export function useReceiptPlayback(item: Receipt, language: Locale) {
  const { i18n } = useTranslation()
  const utterance = useRef<SpeechSynthesisUtterance | null>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<'voice.errors.voiceUnavailable' | 'voice.errors.playback'>()

  useEffect(() => {
    window.speechSynthesis?.getVoices()
    return () => {
      if (!utterance.current) return
      utterance.current = null
      window.speechSynthesis?.cancel()
    }
  }, [])

  function stop() {
    if (utterance.current) {
      utterance.current = null
      window.speechSynthesis.cancel()
    }
    setPlaying(false)
    setError(undefined)
  }

  function listen() {
    setError(undefined)
    const t = i18n.getFixedT(language)
    const fields = [
      [t('receiptList.shop'), item.shop_name],
      [t('receiptList.id'), String(item.entry_id)],
      [t('receiptList.when'), receiptDate(item.created_at, language)],
      ...receiptFields(t, item),
    ]
    try {
      const playback = createUtterance(fields.map(([label, value]) => label + ', ' + value).join('. '), language)
      if (!playback) {
        setError('voice.errors.voiceUnavailable')
        return
      }
      const current = playback.utterance
      utterance.current = current
      setPlaying(true)
      const end = () => {
        if (utterance.current !== current) return
        utterance.current = null
        setPlaying(false)
      }
      current.onend = end
      current.onerror = () => {
        if (utterance.current === current) setError('voice.errors.playback')
        end()
      }
      playback.synthesis.speak(current)
    } catch {
      utterance.current = null
      setPlaying(false)
      setError('voice.errors.playback')
    }
  }

  return { playing, error, listen, stop }
}
