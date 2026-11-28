import { post, request } from '../api'
import type { HistoryEntry, LedgerPage, Receipt, SpeechLanguage } from '../api'
import type { Locale } from '../localization/languages'

type Paise = number | string
export type StoreId = number
export type CustomerTransaction = HistoryEntry
export type CustomerLedgerPage = LedgerPage

export interface CustomerStore {
  store_id: StoreId
  store_name: string
  store_information: { address: string | null }
  outstanding_balance_paise: Paise
  last_transaction_at: string | null
  unread_notification_count: number
}

export interface CustomerNotification {
  id: number
  store_id: StoreId
  store_name: string
  receipt_id: number
  amount_paise: Paise
  created_at: string
  read_at: string | null
  notification_type: 'RECEIPT_AVAILABLE'
}

interface NotificationPage {
  items: CustomerNotification[]
  next_cursor: string | null
  has_more: boolean
}

export interface Invitation {
  invitation_url: string
  expires_at: string
}

export interface LinkStatus {
  linked: boolean
  linked_at: string | null
  invitation_status: 'PENDING' | 'EXPIRED' | 'REVOKED' | 'CLAIMED' | null
  invitation_expiry: string | null
}

export interface InvitationPreview {
  store_id: StoreId
  store_name: string
  customer_name: string
  expires_at: string
}

interface InvitationClaim {
  store_id: StoreId
  store_customer_id: number
  linked_at: string
}

type ReportCustomer = { customer_id: number; customer_name: string }
type DailyParameters = { date: string; timezone: string }

export type VoiceReport = {
  detected_language: SpeechLanguage | null
  localized_text: string
  speech_text: string
} & (
  | { intent: 'COLLECTIONS_QUERY' | 'CREDIT_QUERY'; structured_parameters: DailyParameters; result: { amount_paise: Paise } }
  | { intent: 'TRANSACTION_COUNT_QUERY'; structured_parameters: DailyParameters; result: { count: number } }
  | { intent: 'CUSTOMER_BALANCE_QUERY'; structured_parameters: { customer_id: number }; result: ReportCustomer & { balance_paise: Paise } }
  | { intent: 'TOP_OUTSTANDING_QUERY'; structured_parameters: Record<string, never>; result: { customers: ReportCustomer[]; balance_paise: Paise } }
)

const storePath = (id: StoreId) => '/customer/stores/' + id
const customerPath = (id: number) => '/shopkeeper/customers/' + id
const invitationPath = (token: string) => '/customer-invitations/' + encodeURIComponent(token)
const notificationPath = '/customer/notifications'

function pageQuery(cursor: string | null) {
  const params = new URLSearchParams({ limit: '5' })
  if (cursor !== null) params.set('cursor', cursor)
  return '?' + params
}

export const customerApi = {
  stores: (signal: AbortSignal) => request<CustomerStore[]>('/customer/stores', { signal }),
  store: (id: StoreId, signal: AbortSignal) => request<CustomerStore>(storePath(id), { signal }),
  ledger: (id: StoreId, cursor: string | null, signal: AbortSignal) =>
    request<CustomerLedgerPage>(storePath(id) + '/ledger' + pageQuery(cursor), { signal }),
  receipts: (id: StoreId, signal: AbortSignal) => request<Receipt[]>(storePath(id) + '/receipts', { signal }),
  notifications: (cursor: string | null, signal: AbortSignal) =>
    request<NotificationPage>(notificationPath + pageQuery(cursor), { signal }),
  unread: (signal: AbortSignal) => request<{ unread_count: number }>(notificationPath + '/unread-count', { signal }),
  readNotification: (id: number, signal: AbortSignal) =>
    request<{ id: number; read_at: string }>(notificationPath + '/' + id + '/read', { method: 'POST', signal }),
  readAll: (signal: AbortSignal) =>
    request<{ updated_count: number }>(notificationPath + '/read-all', { method: 'POST', signal }),
}

export const invitationApi = {
  status: (id: number, signal: AbortSignal) => request<LinkStatus>(customerPath(id) + '/link-status', { signal }),
  generate: (id: number, signal: AbortSignal) =>
    request<Invitation>(customerPath(id) + '/invite', { method: 'POST', signal }),
  revoke: (id: number, signal: AbortSignal) =>
    request<LinkStatus>(customerPath(id) + '/invite', { method: 'DELETE', signal }),
  preview: (token: string, signal: AbortSignal) => request<InvitationPreview>(invitationPath(token), { signal }),
  claim: (token: string, signal: AbortSignal) =>
    request<InvitationClaim>(invitationPath(token) + '/claim', { method: 'POST', signal }),
}

export const voiceQuery = (transcript: string, language: Locale, store_id: StoreId, signal: AbortSignal) =>
  post<VoiceReport>('/voice/query', { transcript, language, store_id }, signal)
