import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api'
import { money } from '../format'
import type { Locale } from '../localization/languages'
import { customerApi } from './customerApi'
import type { CustomerNotification } from './customerApi'

export function useNotifications({ language, storesChanged }: { language: Locale; storesChanged: () => void }) {
  const { i18n } = useTranslation()
  const [items, setItems] = useState<CustomerNotification[]>()
  const [cursor, setCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [unread, setUnread] = useState(0)
  const [error, setError] = useState<unknown>()
  const [writeError, setWriteError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window.Notification === 'function' ? window.Notification.permission : 'unsupported')
  const read = useRef<AbortController>(null)
  const write = useRef<AbortController>(null)
  const count = useRef<number>(null)
  const seen = useRef<Set<number>>(null)
  const presentation = useRef({ language, permission, storesChanged })
  useEffect(() => { presentation.current = { language, permission, storesChanged } }, [language, permission, storesChanged])

  const refresh = useCallback(async (includeItems = true) => {
    if (read.current || write.current) return
    const request = new AbortController()
    read.current = request
    try {
      const countResponse = await customerApi.unread(request.signal).then(
        result => ({ result }), (error: unknown) => ({ error }),
      )
      if (request.signal.aborted) return
      if ('error' in countResponse && countResponse.error instanceof ApiError && countResponse.error.status === 401) return
      const previousCount = count.current
      if ('result' in countResponse) {
        count.current = countResponse.result.unread_count
        setUnread(count.current)
        if (previousCount !== null && previousCount !== count.current) presentation.current.storesChanged()
      }
      if (includeItems || previousCount !== count.current || !seen.current) {
        const page = await customerApi.notifications(null, request.signal)
        if (request.signal.aborted) return
        const sorted = [...new Map(page.items.map(note => [note.id, note])).values()]
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        const previous = seen.current
        seen.current = new Set([...(previous ?? []), ...sorted.map(note => note.id)])
        setItems(sorted)
        setCursor(page.has_more ? page.next_cursor : null)
        if (previous && presentation.current.permission === 'granted') {
          const locale = presentation.current.language
          const t = i18n.getFixedT(locale)
          for (const note of sorted) {
            if (note.read_at || previous.has(note.id)) continue
            const fallback = t('portal.notificationMessage', { store: note.store_name, amount: money(note.amount_paise) })
            try {
              const bubble = new window.Notification(t('portal.newReceipt'), {
                body: fallback, tag: 'receipt-' + note.id,
              })
              bubble.onclick = () => window.focus()
            } catch { /* In-app notifications remain available. */ }
          }
        }
      }
      setError('error' in countResponse ? countResponse.error : undefined)
    } catch (cause) {
      if (!request.signal.aborted) setError(cause)
    } finally {
      if (read.current === request) read.current = null
    }
  }, [i18n])

  useEffect(() => {
    void refresh()
    const poll = window.setInterval(() => {
      if (!document.hidden) void refresh(false)
    }, 30_000)
    const returnToApp = () => { if (!document.hidden) void refresh() }
    window.addEventListener('focus', returnToApp)
    document.addEventListener('visibilitychange', returnToApp)
    return () => {
      window.clearInterval(poll)
      window.removeEventListener('focus', returnToApp)
      document.removeEventListener('visibilitychange', returnToApp)
      read.current?.abort()
      read.current = null
      write.current?.abort()
      write.current = null
    }
  }, [refresh])

  async function loadMore() {
    if (cursor === null || read.current || write.current) return
    const request = new AbortController()
    read.current = request
    setError(undefined)
    setLoadingMore(true)
    try {
      const page = await customerApi.notifications(cursor, request.signal)
      if (request.signal.aborted) return
      setItems(previous => [...new Map([...(previous ?? []), ...page.items].map(note => [note.id, note])).values()])
      setCursor(page.has_more && page.next_cursor !== cursor ? page.next_cursor : null)
      for (const note of page.items) seen.current?.add(note.id)
    } catch (cause) {
      if (!request.signal.aborted) setError(cause)
    } finally {
      if (read.current === request) {
        read.current = null
        setLoadingMore(false)
      }
    }
  }

  async function markRead(id?: number) {
    if (write.current) return false
    read.current?.abort()
    read.current = null
    setLoadingMore(false)
    const request = new AbortController()
    write.current = request
    setBusy(true)
    setWriteError(false)
    try {
      const timestamp = id === undefined
        ? (await customerApi.readAll(request.signal), new Date().toISOString())
        : (await customerApi.readNotification(id, request.signal)).read_at
      if (request.signal.aborted) return false
      setItems(previous => previous?.map(note =>
        !note.read_at && (id === undefined || note.id === id) ? { ...note, read_at: timestamp } : note))
      return true
    } catch {
      if (!request.signal.aborted) setWriteError(true)
      return false
    } finally {
      if (write.current === request) {
        write.current = null
        setBusy(false)
        void refresh()
      }
    }
  }

  async function enableBrowser() {
    if (typeof window.Notification !== 'function') return
    try {
      setPermission(await window.Notification.requestPermission())
    } catch {
      setPermission('unsupported')
    }
  }

  return { items, unread, error, writeError, busy, permission, refresh, markRead, enableBrowser, hasMore: cursor !== null, loadingMore, loadMore }
}
