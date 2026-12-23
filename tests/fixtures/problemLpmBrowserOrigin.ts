export const LPM_BROWSER_PATH = '/dev/engine2-lpm'
type DocumentResponse = { status: number; location?: string | null; contentType?: string; body: string }

function localEntry(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password
    || Number(url.port) < 1024 || Number(url.port) > 65535
    || ![LPM_BROWSER_PATH, LPM_BROWSER_PATH + '/'].includes(url.pathname)) throw Error(`UNSAFE_LPM_TEST_ENTRY: ${url.origin}${url.pathname}`)
  return url
}

/** GET documents only, with redirects disabled in the transport. Validate each
 * next URL before reading it; never probe live API or interpret user content. */
export async function resolveLpmBrowserEntry(baseURL: string, getDocument: (url: string) => Promise<DocumentResponse>) {
  let url = localEntry(new URL(LPM_BROWSER_PATH, baseURL).href)
  const visited = new Set<string>(), redirects: { from: string; to: string; status: number }[] = []
  for (let hop = 0; hop < 4; hop++) {
    if (visited.has(url.href)) throw Error('LPM_TEST_REDIRECT_LOOP')
    visited.add(url.href)
    const response = await getDocument(url.href)
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (!response.location) throw Error('LPM_TEST_REDIRECT_WITHOUT_LOCATION')
      const next = localEntry(new URL(response.location, url).href)
      redirects.push({ from: url.href, to: next.href, status: response.status }); url = next
      continue
    }
    if (response.status !== 200 || !response.contentType?.startsWith('text/html')) throw Error(`LPM_TEST_DOCUMENT_FAILED: ${response.status} ${url.href}`)
    if (!response.body.includes('<title>LPM — lokalne testy rozmowy</title>') || !response.body.includes('id="root"') || !response.body.includes('src="/main.tsx"')) throw Error(`WRONG_LPM_TEST_UI: ${url.href}`)
    return { url: url.href, origin: url.origin, redirects }
  }
  throw Error('LPM_TEST_TOO_MANY_REDIRECTS')
}

/** Only resolved UI assets can reach the existing server. All API, including
 * same-origin unexpected endpoints, is intercepted or blocked, never forwarded. */
export function lpmBrowserRequestPolicy(uiOrigin: string, request: { url: string; method: string; resourceType: string }): 'fixture_api' | 'asset' | 'block' {
  const url = new URL(request.url), method = request.method.toUpperCase()
  if (url.origin !== uiOrigin) return 'block'
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    return url.pathname.startsWith('/api/lpm-dev/') && ['GET', 'POST'].includes(method) ? 'fixture_api' : 'block'
  }
  if (method !== 'GET' || request.resourceType === 'document' && ![LPM_BROWSER_PATH, LPM_BROWSER_PATH + '/'].includes(url.pathname)) return 'block'
  return 'asset'
}
