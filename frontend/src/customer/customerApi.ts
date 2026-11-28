import { post, request } from '../api'
import type { HistoryEntry, Receipt, ReceiptStatus, SpeechLanguage } from '../api'
import type { Locale } from '../localization/languages'

type Paise = number | string
export type StoreId = number | string

export interface CustomerStore {
  store_id: StoreId
  store_name: string
  store_identity: string
  outstanding_balance_paise: Paise
  last_transaction_at: string | null
  unread_receipt_count: number
}

export interface CustomerStoreDetail extends CustomerStore {
  address?: string | null
  phone_number?: string | null
}

export interface CustomerTransaction extends Omit<HistoryEntry, 'amount_paise' | 'balance_effect_paise' | 'balance_after_paise'> {
  amount_paise: Paise
  balance_after_paise: Paise
  status: ReceiptStatus | 'RECORDED' | 'PENDING' | null
  receipt_id?: number | null
}

export interface CustomerLedgerPage {
  items: CustomerTransaction[]
  next_cursor: string | null
  has_more: boolean
}

export interface CustomerNotification {
  id: number
  store_id: StoreId
  store_name: string
  receipt_id: number
  amount_paise: Paise
  created_at: string
  read_at: string | null
  message?: string | Partial<Record<Locale, string>>
}

export interface Invitation {
  token: string
  expires_at: string
}

export interface LinkStatus {
  linked: boolean
  invitation: Invitation | null
}

export interface InvitationPreview {
  store_name: string
  expires_at: string
}

export interface VoiceReport {
  original_transcript: string
  detected_language: SpeechLanguage | null
  interpretation: string
  result: { kind: 'amount'; amount_paise: Paise; customer_name?: string }
    | { kind: 'count'; count: number }
    | { kind: 'text'; text: string }
  answer: string
}

const storePath = (id: StoreId) => '/customer/stores/' + encodeURIComponent(id)
const customerPath = (id: number) => '/shopkeeper/customers/' + id
const invitationPath = (token: string) => '/customer-invitations/' + encodeURIComponent(token)

export const customerApi = {
  stores: (signal: AbortSignal) => request<CustomerStore[]>('/customer/stores', { signal }),
  store: (id: StoreId, signal: AbortSignal) => request<CustomerStoreDetail>(storePath(id), { signal }),
  ledger: (id: StoreId, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ limit: '5' })
    if (cursor !== null) params.set('cursor', cursor)
    return request<CustomerLedgerPage>(storePath(id) + '/ledger?' + params, { signal })
  },
  receipts: (id: StoreId, signal: AbortSignal) => request<Receipt[]>(storePath(id) + '/receipts', { signal }),
  notifications: (signal: AbortSignal) => request<CustomerNotification[]>('/customer/notifications', { signal }),
  unread: (signal: AbortSignal) => request<{ unread_count: number }>('/customer/notifications/unread-count', { signal }),
  readNotification: (id: number, signal: AbortSignal) => post<void>('/customer/notifications/' + id + '/read', {}, signal),
  readAll: (signal: AbortSignal) => post<void>('/customer/notifications/read-all', {}, signal),
}

export const invitationApi = {
  status: (id: number, signal: AbortSignal) => request<LinkStatus>(customerPath(id) + '/link-status', { signal }),
  generate: (id: number, signal: AbortSignal) => post<Invitation>(customerPath(id) + '/invite', {}, signal),
  revoke: (id: number, signal: AbortSignal) => request<void>(customerPath(id) + '/invite', { method: 'DELETE', signal }),
  preview: (token: string, signal: AbortSignal) => request<InvitationPreview>(invitationPath(token), { signal }, true),
  claim: (token: string, signal: AbortSignal) => post<void>(invitationPath(token) + '/claim', {}, signal),
}

export const voiceQuery = (original_transcript: string, interface_language: Locale, speech_language: Locale, signal: AbortSignal) =>
  post<VoiceReport>('/voice/query', { original_transcript, interface_language, speech_language }, signal)
