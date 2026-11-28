import { useCallback, useEffect, useRef, useState } from 'react'
import { customerApi } from './customerApi'
import type { CustomerLedgerPage, CustomerTransaction, StoreId } from './customerApi'

function appendTransactions(previous: CustomerTransaction[], incoming: CustomerTransaction[]) {
  const transactions = new Map(previous.map(entry => [entry.id, entry]))
  for (const entry of incoming) {
    if (!transactions.has(entry.id)) transactions.set(entry.id, entry)
  }
  return [...transactions.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}

export function useCustomerLedger(id: StoreId) {
  const [page, setPage] = useState<CustomerLedgerPage>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>()
  const controller = useRef<AbortController>(null)

  const load = useCallback(async (cursor: string | null) => {
    if (controller.current) return
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    setError(undefined)
    try {
      const result = await customerApi.ledger(id, cursor, request.signal)
      if (request.signal.aborted) return
      setPage(previous => ({
        ...result,
        items: appendTransactions(previous?.items ?? [], result.items),
        has_more: result.has_more && result.next_cursor !== null && result.next_cursor !== cursor,
      }))
    } catch (cause) {
      if (!request.signal.aborted) setError(cause)
    } finally {
      if (controller.current === request) {
        controller.current = null
        setLoading(false)
      }
    }
  }, [id])

  useEffect(() => {
    void load(null)
    return () => {
      controller.current?.abort()
      controller.current = null
    }
  }, [load])

  return { page, loading, error, loadMore: () => void load(page?.next_cursor ?? null) }
}
