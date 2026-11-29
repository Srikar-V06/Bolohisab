import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api'
import { Loading, LoadError, useLoad } from '../components'
import { receiptDate } from '../format'
import type { Locale } from '../localization/languages'
import { invitationApi } from './customerApi'
import { invitationUrl } from './invitationLocation'
import './customer.css'

type Feedback = 'generated' | 'copied' | 'shared' | 'copyManually' | 'revoked' | 'actionFailed'

export default function CustomerAppAccess({ customerId, language }: { customerId: number; language: Locale }) {
  const { t } = useTranslation()
  const link = useLoad(useCallback(signal => invitationApi.status(customerId, signal), [customerId]))
  const [feedback, setFeedback] = useState<Feedback>()
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController>(null)
  const [createdUrl, setCreatedUrl] = useState<string>()
  const invitationPending = link.data?.invitation_status === 'PENDING'
  const url = invitationPending && createdUrl
  useEffect(() => () => pending.current?.abort(), [])

  async function update(revoke: boolean) {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setFeedback(undefined)
    try {
      if (revoke) {
        const status = await invitationApi.revoke(customerId, request.signal)
        if (request.signal.aborted) return
        link.setData(status)
        setCreatedUrl(undefined)
      } else {
        const created = await invitationApi.generate(customerId, request.signal)
        if (request.signal.aborted) return
        setCreatedUrl(invitationUrl(created.invitation_url))
        link.setData(previous => previous && {
          ...previous, invitation_status: 'PENDING', invitation_expiry: created.expires_at,
        })
      }
      setFeedback(revoke ? 'revoked' : 'generated')
    } catch (error) {
      if (request.signal.aborted) return
      setFeedback('actionFailed')
      if (error instanceof ApiError && error.status === 409) link.retry()
    } finally {
      if (pending.current === request) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  async function share(native: boolean) {
    if (!url) return
    setFeedback(undefined)
    if (native && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('invitation.shareTitle'), url })
        setFeedback('shared')
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setFeedback('copied')
    } catch {
      setFeedback('copyManually')
    }
  }

  return <section className="portal-access card" aria-labelledby="customer-app-access">
    <h3 id="customer-app-access">{t('invitation.access')}</h3>
    {link.error ? <LoadError error={link.error} retry={link.retry} />
      : !link.data ? <Loading rows={1} text={t('invitation.loadingStatus')} /> : <>
        <p className={link.data.linked ? 'status-chip green' : 'status-chip amber'}>{
          t(link.data.linked ? 'invitation.linked' : 'invitation.notLinked')}</p>
        {invitationPending && link.data.invitation_expiry && <p>{t('invitation.expires', {
          date: receiptDate(link.data.invitation_expiry, language),
        })}</p>}
        {invitationPending && !url && <p className="subtle">{t('invitation.pendingLinkUnavailable')}</p>}
        <div className="portal-actions">
          {!link.data.linked && !invitationPending && <button type="button" className="button button-primary" disabled={busy}
            onClick={() => void update(false)}>{t(busy ? 'invitation.generating' : 'invitation.generate')}</button>}
          {url && <>
            <button type="button" className="button button-secondary" disabled={busy}
              onClick={() => void share(false)}>{t('invitation.copy')}</button>
            <button type="button" className="button button-secondary" disabled={busy}
              onClick={() => void share(true)}>{t('invitation.share')}</button>
          </>}
          {invitationPending && <button type="button" className="button button-secondary" disabled={busy}
            onClick={() => void update(true)}>{t(busy ? 'invitation.revoking' : 'invitation.revoke')}</button>}
        </div>
        {url && feedback === 'copyManually' && <input className="portal-link-input" readOnly value={url}
          aria-label={t('invitation.link')} onFocus={event => event.currentTarget.select()} />}
        {feedback && <p className={feedback === 'actionFailed' ? 'notice notice-error' : 'subtle'}
          role={feedback === 'actionFailed' ? 'alert' : 'status'}>{t(`invitation.${feedback}`)}</p>}
      </>}
  </section>
}
