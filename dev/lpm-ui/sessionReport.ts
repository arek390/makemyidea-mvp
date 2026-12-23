import type { LpmSessionExport } from '../../src/lib/server/problem-lpm/devSessionReport'
export type SessionReport = { sessionId: string; markdown: string; json?: LpmSessionExport }

/** Loading and clipboard failures are separate; a loaded report remains downloadable. */
export async function copySessionReport(load: () => Promise<SessionReport>, write: (text: string) => Promise<void>) {
  let report: SessionReport
  try { report = await load() }
  catch { return { status: 'error' as const, message: 'Nie udało się pobrać sesji z backendu. Spróbuj ponownie.', report: null } }
  try {
    await write(report.markdown)
    return { status: 'success' as const, message: 'Skopiowano sesję', report }
  } catch {
    return { status: 'error' as const, message: 'Nie udało się skopiować sesji do schowka. Spróbuj ponownie lub pobierz pełny raport .md.', report }
  }
}

export function downloadSessionReport(report: SessionReport, format: 'md' | 'json' = 'md') {
  if (format === 'json' && !report.json) throw new Error('JSON_REPORT_UNAVAILABLE')
  const url = URL.createObjectURL(new Blob([format === 'json' ? JSON.stringify(report.json, null, 2) : report.markdown], { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url; link.download = `${report.sessionId.replace(/[^\w-]/g, '_')}.${format}`
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
