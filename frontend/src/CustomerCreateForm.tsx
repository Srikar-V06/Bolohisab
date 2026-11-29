import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from './api'
import type { Customer } from './api'

export default function CustomerCreateForm({ initialName = '', onCreated, cancel }: {
  initialName?: string
  onCreated: (customer: Customer) => void
  cancel: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController>(null)
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'addInvalid' | 'addFailed'>()

  useEffect(() => {
    input.current?.focus()
    return () => request.current?.abort()
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current) return
    const trimmed = name.trim()
    if (!trimmed || Array.from(trimmed).length > 120) {
      setError('addInvalid')
      input.current?.focus()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(undefined)
    try {
      const customer = await api.createCustomer(trimmed, controller.signal)
      if (!controller.signal.aborted) onCreated(customer)
    } catch {
      if (!controller.signal.aborted) setError('addFailed')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <form className="customer-create card" onSubmit={submit} noValidate>
    <label htmlFor={id}>{t('customerList.name')}</label>
    <input id={id} ref={input} value={name} required maxLength={120} disabled={busy}
      aria-invalid={error === 'addInvalid' || undefined}
      onChange={event => { setName(event.target.value); setError(undefined) }} />
    {error && <p className="notice notice-error" role="alert">{t(
      error === 'addInvalid' ? 'customerList.addInvalid' : 'customerList.addFailed',
    )}</p>}
    <div className="sheet-actions">
      <button className="button button-secondary" type="button" onClick={cancel} disabled={busy}>{t('common.cancel')}</button>
      <button className="button button-primary" type="submit" disabled={busy}>
        {t(busy ? 'customerList.adding' : 'customerList.add')}
      </button>
    </div>
  </form>
}
