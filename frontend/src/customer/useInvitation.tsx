import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api'
import type { Account } from '../api'
import { invitationApi } from './customerApi'
import type { InvitationPreview } from './customerApi'
import { invitationFromLocation } from './invitationLocation'

type Outcome = { type: 'success'; store: string; accountId: number } | { type: 'error'; error: unknown; retryable: boolean }
const invitationErrors = {
  INVITATION_NOT_FOUND: 'invalid', INVITATION_INVALID: 'invalid', INVALID_INVITATION: 'invalid',
  INVITATION_EXPIRED: 'expired', INVITATION_REVOKED: 'revokedError', INVITATION_ALREADY_CLAIMED: 'alreadyClaimed',
  ROLE_FORBIDDEN: 'wrongRole', CSRF_INVALID: 'csrfError',
} as const

export function useInvitation(account: Account | undefined, finish: (route: string) => void) {
  const [token, setToken] = useState(() => invitationFromLocation(window.location))
  const [preview, setPreview] = useState<InvitationPreview>()
  const [outcome, setOutcome] = useState<Outcome>()
  const [revision, setRevision] = useState(0)
  const ready = account?.role === 'CUSTOMER'

  useEffect(() => {
    if (!token || (preview && !ready)) return
    const operation = new AbortController()
    async function process(currentToken: string) {
      try {
        const data = preview ?? await invitationApi.preview(currentToken, operation.signal)
        if (operation.signal.aborted) return
        if (!ready) { setPreview(data); return }
        await invitationApi.claim(currentToken, operation.signal)
        if (operation.signal.aborted) return
        if (account) setOutcome({ type: 'success', store: data.store_name, accountId: account.id })
      } catch (error) {
        if (operation.signal.aborted || (ready && error instanceof ApiError && error.status === 401)) return
        const retryable = !(error instanceof ApiError) || (error.status ?? 500) >= 500 || error.code === 'CSRF_INVALID'
        const safeError = error instanceof ApiError && error.code.includes(currentToken) ? undefined : error
        setOutcome({ type: 'error', error: safeError, retryable })
        if (retryable) return
      }
      setToken(undefined)
      setPreview(undefined)
      finish(ready ? '#customer' : account ? '#speak' : '')
    }
    void process(token)
    return () => operation.abort()
  }, [account, finish, preview, ready, revision, token])

  useEffect(() => {
    function captureNewLink() {
      const newToken = invitationFromLocation(window.location)
      if (!newToken) return
      setPreview(undefined)
      setOutcome(undefined)
      setToken(newToken)
    }
    window.addEventListener('hashchange', captureNewLink)
    return () => window.removeEventListener('hashchange', captureNewLink)
  }, [])

  function disconnect() {
    setOutcome(undefined)
    if (token) finish('')
  }

  function leave() {
    setToken(undefined)
    setPreview(undefined)
    setOutcome(undefined)
    finish('#speak')
  }

  function retry() {
    setOutcome(undefined)
    setRevision(value => value + 1)
  }

  const currentOutcome = outcome?.type === 'success' && outcome.accountId !== account?.id ? undefined : outcome
  return { token, preview, outcome: currentOutcome, disconnect, leave, retry }
}

export function InvitationNotice({ invitation, customer }: {
  invitation: ReturnType<typeof useInvitation>; customer?: boolean
}) {
  const { t } = useTranslation()
  const { token, outcome, preview, retry } = invitation
  if (outcome?.type === 'success') return <p className="notice" role="status">
    {t('invitation.claimed', { store: outcome.store })}
  </p>
  if (outcome?.type === 'error') {
    const error = outcome.error
    const code = error instanceof ApiError ? error.code : undefined
    const key = code && Object.hasOwn(invitationErrors, code)
      ? invitationErrors[code as keyof typeof invitationErrors] : undefined
    const detail = code && code !== 'REQUEST_FAILED' && (!token || !code.includes(token)) ? code : undefined
    return <div className="notice notice-error" role="alert">
      <p>{key ? t(`invitation.${key}`) : detail ? t('invitation.backendError', { detail }) : t('invitation.claimError')}</p>
      {outcome.retryable && <button type="button" className="button button-secondary" onClick={retry}>{t('common.retry')}</button>}
    </div>
  }
  if (!token) return null
  return <p className="notice" role="status">{customer ? t('invitation.claiming')
    : preview ? t('invitation.signInToLink', { store: preview.store_name }) : t('invitation.checking')}</p>
}
