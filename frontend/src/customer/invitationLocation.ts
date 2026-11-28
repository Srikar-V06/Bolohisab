export function invitationFromLocation(location: Location) {
  const match = (location.hash.match(/^#\/?invite\/([^/]+)$/) ?? location.pathname.match(/^\/invite\/([^/]+)\/?$/))?.[1]
  if (!match) return new URLSearchParams(location.search).get('invite') || undefined
  try { return decodeURIComponent(match) } catch { return match }
}

export function invitationUrl(token: string) {
  return new URL('/#/invite/' + encodeURIComponent(token), window.location.origin).href
}

export function replaceInvitationLocation(route: string) {
  const url = new URL(window.location.href)
  if (/^\/invite\//.test(url.pathname)) url.pathname = '/'
  url.searchParams.delete('invite')
  url.hash = route
  window.history.replaceState(window.history.state, '', url)
}
