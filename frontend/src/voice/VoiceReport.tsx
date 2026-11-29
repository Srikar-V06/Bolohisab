import { Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VoiceReport as Report } from '../customer/customerApi'
import { money } from '../format'
import type { Locale } from '../localization/languages'
import { createUtterance } from './browserSpeech'

export default function VoiceReport({ report, language }: { report: Report; language: Locale }) {
  const { t } = useTranslation()
  const [playbackError, setPlaybackError] = useState(false)
  const playing = useRef<SpeechSynthesisUtterance>(null)
  const { result } = report
  const value = 'amount_paise' in result ? money(result.amount_paise)
    : 'count' in result ? new Intl.NumberFormat(language).format(result.count) : money(result.balance_paise)
  const customerNames = 'customers' in result
    ? new Intl.ListFormat(language).format(result.customers.map(customer => customer.customer_name))
    : 'customer_name' in result ? result.customer_name : undefined

  useEffect(() => () => {
    if (!playing.current) return
    playing.current = null
    window.speechSynthesis?.cancel()
  }, [])

  function listen() {
    setPlaybackError(false)
    try {
      const playback = createUtterance(report.speech_text, language)
      if (!playback) { setPlaybackError(true); return }
      const { synthesis, utterance } = playback
      playing.current = utterance
      synthesis.cancel()
      utterance.onend = () => { if (playing.current === utterance) playing.current = null }
      utterance.onerror = () => {
        if (playing.current !== utterance) return
        playing.current = null
        setPlaybackError(true)
      }
      synthesis.speak(utterance)
    } catch { setPlaybackError(true) }
  }

  return <section className="portal-report card" aria-label={t('reports.title')}>
    <dl>
      <div><dt>{t('reports.interpretation')}</dt><dd>{t(`reports.intents.${report.intent}`)}</dd></div>
      <div><dt>{t('reports.result')}</dt><dd>{customerNames
        ? <>{customerNames}{' · '}</> : null}<strong>{value}</strong></dd></div>
    </dl>
    <p lang={language}>{report.localized_text}</p>
    <button type="button" className="button button-secondary" onClick={listen}>
      <Volume2 size={17} aria-hidden="true" />{t('reports.listen')}
    </button>
    {playbackError && <p className="subtle" role="status">{t('voice.errors.voiceUnavailable')}</p>}
  </section>
}
