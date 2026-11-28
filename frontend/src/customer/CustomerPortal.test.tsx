// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSessionCsrf } from '../api'
import type { Receipt } from '../api'
import AuthenticatedApp from '../auth/AuthenticatedApp'
import { i18n, localizationReady } from '../localization/i18n'
import CustomerAppAccess from './CustomerAppAccess'
import type { CustomerNotification, CustomerStore, CustomerTransaction } from './customerApi'

const request = vi.fn<(path: string, options?: RequestInit) => Promise<Response>>()
const response = (body?: unknown, status = 200) =>
  Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }))
const buyer = { id: 2, full_name: 'Anand', role: 'CUSTOMER', shop_id: null }
const seller = { id: 3, full_name: 'Sita', role: 'SHOPKEEPER', shop_id: 15 }
const date = '2026-11-27T05:00:00Z'
const store = {
  store_id: 15, store_name: 'Sharma Kirana', store_information: { address: 'Lake Road' }, outstanding_balance_paise: 125000,
  last_transaction_at: date, unread_notification_count: 1,
} satisfies CustomerStore
const anotherStore = { ...store, store_id: 18, store_name: 'Balaji Stores', unread_notification_count: 0 }
const receipt = {
  entry_id: 8, receipt_id: 300, customer_id: 4, shop_name: store.store_name,
  customer_name: buyer.full_name, amount_paise: 45000, balance_after_paise: 125000, created_at: date,
  type: 'PAYMENT', payment_method: 'UPI', issued_at: date, sent_at: date, confirmed_at: null,
  language: 'en-IN', status: 'SENT', share_token: null, share_url: 'https://receipts.example/api/receipts/share/receipt-token',
  dispute: null,
} satisfies Receipt
const note = {
  id: 45, store_id: 15, store_name: 'Sharma Kirana', receipt_id: 300, amount_paise: 45000, created_at: date,
  read_at: null, notification_type: 'RECEIPT_AVAILABLE',
} satisfies CustomerNotification
function transaction(id: number, amount: number): CustomerTransaction {
  return {
    id, type: 'PAYMENT', amount_paise: amount, balance_after_paise: 125000, payment_method: 'UPI',
    created_at: '2026-11-' + String(15 + id) + 'T05:00:00Z', balance_effect_paise: -amount,
  }
}

const notificationPath = '/api/customer/notifications?limit=5'
const notificationPage = (items: CustomerNotification[], next_cursor: string | null = null) =>
  response({ items, next_cursor, has_more: next_cursor !== null })

const linkStatus = {
  linked: false, linked_at: null, invitation_status: null, invitation_expiry: null,
}
const invitePreview = { store_id: store.store_id, store_name: store.store_name, customer_name: buyer.full_name, expires_at: date }

function base(path: string) {
  if (path === '/api/auth/me') return response(buyer)
  if (path === '/api/auth/csrf') return response({ csrf_token: 'csrf-test' })
  if (path === '/api/customer/stores') return response([store, anotherStore])
  if (path === '/api/customer/stores/15') return response(store)
  if (path === '/api/customer/stores/18') return response(anotherStore)
  if (path === '/api/customer/stores/15/receipts') return response([receipt])
  if (path === '/api/customer/stores/18/receipts') return response([])
  if (path.includes('/ledger?')) return response({ items: [], next_cursor: null, has_more: false })
  if (path === notificationPath) return notificationPage([])
  if (path === '/api/customer/notifications/unread-count') return response({ unread_count: 0 })
  throw Error('Unexpected request ' + path)
}

beforeEach(async () => {
  await localizationReady
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  }
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  await i18n.changeLanguage('en-IN')
  request.mockReset().mockImplementation(base)
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('scrollTo', vi.fn())
  setSessionCsrf()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}
const requestsTo = (path: string) => request.mock.calls.filter(([requestPath]) => requestPath === path)

it('shows a Hindi empty state and switches the app to English', async () => {
  await i18n.changeLanguage('hi-IN')
  request.mockImplementation(path => path === '/api/customer/stores' ? response([]) : base(path))
  render(<AuthenticatedApp />)
  await screen.findByRole('heading', { name: 'मेरी दुकानें' })
  await screen.findByRole('heading', { name: 'कोई दुकान जुड़ी नहीं है' })
  fireEvent.change(screen.getByRole('combobox', { name: 'ऐप की भाषा' }), { target: { value: 'en-IN' } })
  await screen.findByRole('heading', { name: 'No linked stores' })
  expect(request.mock.calls.every(([, options]) => options?.credentials === 'include')).toBe(true)
})

it('loads five store-specific transactions, keeps them through retry and appends unique rows in order', async () => {
  const ledger = '/api/customer/stores/15/ledger?limit=5'
  const initial = [transaction(5, 50000), transaction(9, 90000), transaction(8, 45000), transaction(7, 70000), transaction(6, 60000)]
  const next = [transaction(3, 30000), transaction(5, 50000), transaction(4, 40000), transaction(2, 20000), transaction(1, 10000)]
  let nextAttempt = 0
  let complete: (result: Response) => void = () => {}
  request.mockImplementation(path => {
    if (path === ledger) return response({ items: initial, next_cursor: 'next /', has_more: true })
    if (path === ledger + '&cursor=next+%2F') {
      if (nextAttempt++ === 0) return new Promise(resolve => { complete = resolve })
      return response({ items: next, next_cursor: null, has_more: false })
    }
    if (path === '/api/customer/stores/18/ledger?limit=5') {
      return response({ items: [transaction(1, 3300)], next_cursor: null, has_more: false })
    }
    return base(path)
  })
  render(<AuthenticatedApp />)
  const sharma = await screen.findByRole('button', { name: /Sharma Kirana.*Shop #15.*₹1,250/ })
  expect(screen.getByRole('button', { name: /Balaji Stores/ })).toBeTruthy()
  fireEvent.click(sharma)
  const history = await screen.findByRole('region', { name: 'Transaction history' })
  const rows = () => within(history).getAllByRole('listitem')
  await waitFor(() => expect(rows()).toHaveLength(5))
  expect(within(rows()[0]).getByText('₹900')).toBeTruthy()
  expect(within(rows()[0]).getByText('Payment method · UPI')).toBeTruthy()
  expect(within(rows()[0]).getByText('Recorded')).toBeTruthy()
  expect(rows()[0].querySelector('time')?.textContent).toContain('10:30')
  click('Load more')
  expect((screen.getByRole('button', { name: 'Loading transactions…' }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => complete(await response({ detail: 'UNAVAILABLE' }, 503)))
  expect(rows()).toHaveLength(5)
  click('Try again')
  await waitFor(() => expect(rows()).toHaveLength(9))
  expect(within(rows()[8]).getByText('₹100')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  expect(screen.getByText('All transactions shown.')).toBeTruthy()
  click('Back to My Stores')
  click(/Balaji Stores/)
  await screen.findByText('₹33')
  expect(screen.queryByText('₹900')).toBeNull()
})

it('opens the receipt from a transaction, shows its balance and changes receipt language independently', async () => {
  request.mockImplementation(path => path.includes('/ledger?')
    ? response({ items: [transaction(8, 45000)], has_more: false, next_cursor: null })
    : base(path))
  render(<AuthenticatedApp />)
  fireEvent.click(await screen.findByRole('button', { name: /Sharma Kirana/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Open receipt' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Receipt preview' }))
  expect(dialog.getByText('Balance after transaction')).toBeTruthy()
  expect(dialog.getByText('₹1,250')).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Listen to receipt' })).toBeTruthy()
  expect(dialog.getByRole('link', { name: 'Confirm transaction' }).getAttribute('href')).toContain('?language=en-IN#confirm')
  expect(dialog.getByRole('link', { name: 'Report discrepancy' }).getAttribute('href')).toContain('#response-actions')
  fireEvent.change(dialog.getByRole('combobox', { name: 'Receipt language' }), { target: { value: 'hi-IN' } })
  expect(dialog.getByRole('article').getAttribute('lang')).toBe('hi-IN')
  expect(document.documentElement.lang).toBe('en-IN')
})

it('generates, shares via clipboard fallback and revokes a shopkeeper invitation', async () => {
  const clipboard = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboard } })
  const path = '/api/shopkeeper/customers/7'
  request.mockImplementation((url, options) => {
    if (url === path + '/link-status') return response(linkStatus)
    if (url === path + '/invite') return options?.method === 'DELETE' ? response({ ...linkStatus, invitation_status: 'REVOKED' })
      : response({ invitation_url: '/api/customer-invitations/invite-token', expires_at: date }, 201)
    throw Error(url)
  })
  setSessionCsrf('csrf-test')
  render(<CustomerAppAccess customerId={7} language="en-IN" />)
  await screen.findByText('Not Linked')
  click('Generate Invitation')
  await screen.findByText('Invitation created.')
  expect(screen.getByText(/^Expires/)).toBeTruthy()
  click('Share Invitation Link')
  await waitFor(() => expect(clipboard).toHaveBeenCalledWith(window.location.origin + '/#/invite/invite-token'))
  click('Revoke Invitation')
  await screen.findByText('Invitation revoked.')
  expect(screen.queryByRole('button', { name: 'Copy Invitation Link' })).toBeNull()
  expect(requestsTo(path + '/invite').map(([, init]) => [init?.method, new Headers(init?.headers).get('X-CSRF-Token')]))
    .toEqual([['POST', 'csrf-test'], ['DELETE', 'csrf-test']])
})

it('keeps an invitation in memory through login, claims with CSRF and refreshes stores', async () => {
  window.history.replaceState(null, '', '/#/invite/invite-token')
  let signedIn = false
  let claimed = false
  request.mockImplementation(path => {
    if (path === '/api/auth/me' && !signedIn) return response({ detail: 'AUTH_REQUIRED' }, 401)
    if (path === '/api/auth/login') { signedIn = true; return response(buyer) }
    if (path === '/api/customer-invitations/invite-token') return signedIn ? response(invitePreview) : response({ detail: 'AUTH_REQUIRED' }, 401)
    if (path === '/api/customer-invitations/invite-token/claim') {
      claimed = true
      return response({ store_id: store.store_id, store_customer_id: 4, linked_at: date })
    }
    if (path === '/api/customer/stores') return response(claimed ? [store] : [])
    return base(path)
  })
  render(<AuthenticatedApp />)
  await screen.findByRole('heading', { name: 'Customer sign-in' })
  await screen.findByText(/accept this store invitation/)
  expect(requestsTo('/api/customer-invitations/invite-token')).toHaveLength(0)
  expect(requestsTo('/api/customer-invitations/invite-token/claim')).toHaveLength(0)
  fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '9876543210' } })
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'test password' } })
  click('Sign in')
  await screen.findByText('Sharma Kirana was added to My Stores.')
  await screen.findByRole('button', { name: /Sharma Kirana/ })
  expect(window.location.hash).toBe('#customer')
  const [[, mutation]] = requestsTo('/api/customer-invitations/invite-token/claim')
  expect(new Headers(mutation?.headers).get('X-CSRF-Token')).toBe('csrf-test')
  expect(JSON.stringify(window.localStorage)).not.toContain('invite-token')
})

it('renders the actual claim error, clears the URL and does not add the store', async () => {
  window.history.replaceState(null, '', '/invite/expired?invite=expired')
  request.mockImplementation(path => {
    if (path === '/api/customer-invitations/expired') return response(invitePreview)
    if (path === '/api/customer-invitations/expired/claim') return response({ detail: 'This link was cancelled by the store.' }, 410)
    if (path === '/api/customer/stores') return response([])
    return base(path)
  })
  render(<AuthenticatedApp />)
  await screen.findByText(/This link was cancelled by the store/)
  expect(window.location.pathname + window.location.search + window.location.hash).toBe('/#customer')
  expect(screen.queryByRole('button', { name: /Sharma Kirana/ })).toBeNull()
})

it('offers an invalid-link message after preview fails and never sends a claim', async () => {
  window.history.replaceState(null, '', '/#/invite/invalid')
  request.mockImplementation(path => path === '/api/customer-invitations/invalid'
    ? response({ detail: 'INVITATION_INVALID' }, 404) : base(path))
  render(<AuthenticatedApp />)
  await screen.findByText('This invitation link is invalid.')
  expect(window.location.href).not.toContain('invalid')
  expect(requestsTo('/api/customer-invitations/invalid/claim')).toHaveLength(0)
})

it('does not claim an invitation from a shopkeeper session', async () => {
  window.history.replaceState(null, '', '/#/invite/invite-token')
  request.mockImplementation(path => {
    if (path === '/api/auth/me') return response(seller)
    if (path === '/api/customer-invitations/invite-token') return response({ detail: 'ROLE_FORBIDDEN' }, 403)
    return base(path)
  })
  render(<AuthenticatedApp />)
  await screen.findByRole('heading', { name: 'This invitation requires a customer account' })
  expect(requestsTo('/api/customer-invitations/invite-token/claim')).toHaveLength(0)
})

it('deduplicates notification rows, uses the count and opens the receipt in its own store', async () => {
  let read = false
  request.mockImplementation(path => {
    if (path.endsWith('/unread-count')) return response({ unread_count: read ? 0 : 1 })
    if (path === notificationPath) return notificationPage([note, { ...note, read_at: read ? date : null }])
    if (path.endsWith('/45/read')) { read = true; return response({ id: note.id, read_at: date }) }
    return base(path)
  })
  render(<AuthenticatedApp />)
  fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }))
  const alerts = within(await screen.findByRole('dialog', { name: 'Notifications' }))
  await alerts.findByText('A new receipt for ₹450 was added to your Sharma Kirana khata.')
  expect(alerts.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.click(alerts.getByRole('button', { name: /Sharma Kirana/ }))
  const preview = await screen.findByRole('dialog', { name: 'Receipt preview' })
  expect(within(preview).getByText('Sharma Kirana')).toBeTruthy()
  expect(requestsTo('/api/customer/stores/15/receipts')).toHaveLength(1)
  expect(requestsTo('/api/customer/notifications/45/read')).toHaveLength(1)
  await screen.findByRole('button', { name: 'Notifications' })
})

it('refreshes the unread count on focus and every 30 seconds, then stops polling on logout', async () => {
  vi.useFakeTimers()
  const count = '/api/customer/notifications/unread-count'
  request.mockImplementation(path => {
    if (path === '/api/auth/logout') return response(undefined, 204)
    if (path === '/api/customer/notifications/read-all') return response({ updated_count: 1 })
    if (path === count) return response({ unread_count: 1 })
    return base(path)
  })
  await act(async () => { render(<AuthenticatedApp />) })
  expect(requestsTo(count)).toHaveLength(1)
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(requestsTo(count)).toHaveLength(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
  expect(requestsTo(count)).toHaveLength(3)
  await act(async () => click('Notifications, 1 unread'))
  await act(async () => click('Mark all as read'))
  expect(requestsTo('/api/customer/notifications/read-all')).toHaveLength(1)
  click('Close')
  await act(async () => click('Sign out'))
  const before = requestsTo(count).length
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(requestsTo(count)).toHaveLength(before)
  expect(screen.queryByRole('heading', { name: 'My Stores' })).toBeNull()
})

it('asks for browser permission only on click and keeps in-app notifications when denied', async () => {
  const ask = vi.fn().mockResolvedValue('denied')
  vi.stubGlobal('Notification', class { static permission = 'default'; static requestPermission = ask })
  request.mockImplementation(path => path === notificationPath ? notificationPage([note]) : base(path))
  render(<AuthenticatedApp />)
  fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }))
  await screen.findByText('A new receipt for ₹450 was added to your Sharma Kirana khata.')
  expect(ask).not.toHaveBeenCalled()
  click('Enable browser notifications')
  await screen.findByText(/Browser alerts are blocked/)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(screen.getByText('A new receipt for ₹450 was added to your Sharma Kirana khata.')).toBeTruthy()
})

it('clears store data when the customer session expires during notification refresh', async () => {
  let expired = false
  const path = '/api/customer/notifications/unread-count'
  request.mockImplementation(url => url === path && expired ? response({ detail: 'AUTH_REQUIRED' }, 401) : base(url))
  render(<AuthenticatedApp />)
  await screen.findByRole('button', { name: /Sharma Kirana/ })
  await waitFor(() => expect(requestsTo(notificationPath)).toHaveLength(1))
  expired = true
  await act(async () => window.dispatchEvent(new Event('focus')))
  await screen.findByText('Your session expired. Sign in again.')
  expect(screen.queryByRole('button', { name: /Sharma Kirana/ })).toBeNull()
  const before = requestsTo(path).length
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(requestsTo(path)).toHaveLength(before)
})

it('loads older notifications from the backend cursor', async () => {
  const older = { ...note, id: 39, store_name: 'Balaji Stores', read_at: date }
  request.mockImplementation(path => {
    if (path === notificationPath) return notificationPage([note], '45')
    if (path === notificationPath + '&cursor=45') return notificationPage([older])
    return base(path)
  })
  render(<AuthenticatedApp />)
  await screen.findByRole('heading', { name: 'My Stores' })
  click('Notifications')
  await screen.findByRole('button', { name: 'Load more' })
  click('Load more')
  const dialog = within(screen.getByRole('dialog', { name: 'Notifications' }))
  await dialog.findByRole('button', { name: /Balaji Stores/ })
  expect(dialog.getAllByRole('listitem')).toHaveLength(2)
  expect(dialog.queryByRole('button', { name: 'Load more' })).toBeNull()
})

it('can revoke a pending invitation whose one-time link is no longer available', async () => {
  request.mockImplementation(path => {
    if (path.endsWith('/link-status')) return response({ ...linkStatus, invitation_status: 'PENDING', invitation_expiry: date })
    if (path.endsWith('/invite')) return response({ ...linkStatus, invitation_status: 'REVOKED' })
    throw Error(path)
  })
  render(<CustomerAppAccess customerId={7} language="en-IN" />)
  await screen.findByRole('button', { name: 'Revoke Invitation' })
  expect(screen.queryByRole('button', { name: 'Copy Invitation Link' })).toBeNull()
  click('Revoke Invitation')
  await screen.findByRole('button', { name: 'Generate Invitation' })
})
