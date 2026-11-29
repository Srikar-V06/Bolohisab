// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setSessionCsrf } from '../api'
import { i18n, localizationReady } from '../localization/i18n'
import type { Locale } from '../localization/languages'
import VoiceEntry from './VoiceEntry'

const { capture } = vi.hoisted(() => ({
  capture: vi.fn<(emit: (transcript: string, locale: Locale) => void) => void>(),
}))
vi.mock('./useRecognition', () => ({
  useRecognition: (emit: (transcript: string, locale: Locale) => void) => ({
    start: () => capture(emit), stop: vi.fn(), cancel: vi.fn(), supported: true, status: 'idle',
  }),
}))
const send = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>()
const response = (value: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(value), { status }))

beforeEach(async () => {
  await localizationReady
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  }
  window.localStorage.clear()
  setSessionCsrf('csrf-report')
  vi.stubGlobal('fetch', send)
  send.mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setSessionCsrf()
})

it.each([
  { locale: 'en-IN', transcript: 'How much money came in today?', answer: 'You received ₹840 today.',
    mode: 'Ask for a report', dialog: 'Voice report', mic: 'Start recording', interpretation: 'Collections today', result: '₹840' },
  { locale: 'hi-IN', transcript: 'आज कितने लेन-देन हुए?', answer: 'आज 7 लेन-देन हुए।',
    mode: 'रिपोर्ट पूछें', dialog: 'आवाज़ से रिपोर्ट', mic: 'रिकॉर्डिंग शुरू करें', interpretation: 'आज के कुल लेन-देन', result: '7' },
] as const)('displays the backend report and localized answer in $locale', async data => {
  await i18n.changeLanguage(data.locale)
  capture.mockImplementation(emit => emit(data.transcript, data.locale))
  send.mockImplementation(url => url === '/api/voice/query'
    ? response({
      detected_language: data.locale,
      intent: data.locale === 'en-IN' ? 'COLLECTIONS_QUERY' : 'TRANSACTION_COUNT_QUERY',
      structured_parameters: { date: '2026-11-28', timezone: 'Asia/Kolkata' },
      result: data.locale === 'en-IN' ? { amount_paise: 84000 } : { count: 7 },
      localized_text: data.answer, speech_text: data.answer,
    })
    : response([]))
  render(<VoiceEntry language={data.locale} storeId={17} />)
  fireEvent.click(screen.getByRole('button', { name: data.mode }))
  fireEvent.click(screen.getByRole('button', { name: data.mic }))
  const sheet = within(await screen.findByRole('dialog', { name: data.dialog }))
  await sheet.findByText(data.answer)
  expect(sheet.getByText(data.transcript)).toBeTruthy()
  expect(sheet.getByText(data.interpretation)).toBeTruthy()
  expect(sheet.getByText(data.result)).toBeTruthy()
  const request = send.mock.calls.find(([path]) => path === '/api/voice/query')?.[1]
  expect(JSON.parse(String(request?.body))).toEqual({
    transcript: data.transcript, language: data.locale, store_id: 17,
  })
  expect(request?.credentials).toBe('include')
  expect(new Headers(request?.headers).get('X-CSRF-Token')).toBe('csrf-report')
  expect(send.mock.calls.some(([path]) => path === '/api/voice/parse' || path === '/api/voice/confirm')).toBe(false)
})
