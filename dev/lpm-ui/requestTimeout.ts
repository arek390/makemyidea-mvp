/** Wait past the configured local Controller cycle; ordinary requests keep 65 s. */
export function lpmRequestTimeoutMs(path: string, cycleMs?: number): number {
  if (!/^\/api\/lpm-dev\/sessions\/lpm_[\w-]+\/run$/.test(path) || !Number.isSafeInteger(cycleMs) || cycleMs! <= 5000 || cycleMs! > 2_147_473_647) return 65000
  return Math.max(65000, cycleMs! + 10000)
}
