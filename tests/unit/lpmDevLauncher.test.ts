import { EventEmitter } from 'node:events'
import { describe, it, expect, vi } from 'vitest'

describe('dev:all local process wiring (spawn is stubbed)', () => {
  it('starts LPM alongside the unchanged app servers, pins the same port and stops all children', async () => {
    const children: (EventEmitter & { kill: ReturnType<typeof vi.fn> })[] = []
    const spawn = vi.fn((_command: string, _args: string[], _options: { env?: NodeJS.ProcessEnv }) => { const child = Object.assign(new EventEmitter(), { kill: vi.fn() }); children.push(child); return child })
    vi.doMock('node:child_process', () => ({ spawn }))
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const on = vi.spyOn(process, 'on').mockImplementation(() => process)
    vi.stubEnv('LPM_DEV_PORT', '5185')
    try {
      await import('../../scripts/dev-all.mjs')
      expect(spawn).toHaveBeenCalledTimes(3)
      const lpm = spawn.mock.calls.find(c => c[1]?.[0] === 'scripts/run-lpm-browser.mjs')
      const frontend = spawn.mock.calls.find(c => c[1]?.[0] === 'run')
      const legacyServer = spawn.mock.calls.find(c => c[1]?.[0] === '--watch')
      expect(lpm?.[2]).toMatchObject({ env: { LPM_DEV_PORT: '5185' } })
      expect(frontend?.[2]).toMatchObject({ env: { LPM_DEV_PORT: '5185' } })
      expect(legacyServer?.[1]).toEqual(['--watch', 'server.mjs'])
      children[0].emit('exit', 1)
      for (const child of children) expect(child.kill).toHaveBeenCalledWith('SIGINT')
      expect(exit).toHaveBeenCalledWith(1)
    } finally { exit.mockRestore(); on.mockRestore(); vi.unstubAllEnvs(); vi.doUnmock('node:child_process') }
  })
})
