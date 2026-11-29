export function invitationFromLocation(location: Location) {
  const match = (location.hash.match(/^#\/?invite\/([^/]+)$/) ?? location.pathname.match(/^\/invite\/([^/]+)\/?$/))?.[1]
  if (!match) return new URLSearchParams(location.search).get('invite') || undefined
  try { return decodeURIComponent(match) } catch { return match }
}

export function invitationUrl(value: string) {
  const url = new URL(value, window.location.origin)
  const token = url.pathname.match(/^\/api\/customer-invitations\/([A-Za-z0-9_-]+)$/)?.[1]
  if (!token || (url.protocol !== 'https:' && url.protocol !== 'http:')) throw Error('Invalid invitation URL')
  return new URL('/#/invite/' + token, url.origin).href
}

export function replaceInvitationLocation(route: string) {
  const url = new URL(window.location.href)
  if (/^\/invite\//.test(url.pathname)) url.pathname = '/'
  url.searchParams.delete('invite')
  url.hash = route
  window.history.replaceState(window.history.state, '', url)
}
