import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { ProblemV2Page } from '../../src/makemyproblem-v2/ProblemV2Page'
import { createProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

afterEach(() => vi.unstubAllGlobals())

it.each(['pl', 'en'] as const)('restores the continuity explanation and retry action from saved state (%s)', (language) => {
  const session = createProblemV2Session(language)
  session.messages = [{ id: 'u1', role: 'user', content: 'My preserved description.', replyToQuestionId: null, createdAt: '2026-10-09T10:00:00Z' }]
  session.pendingOperation = { operation: 'facilitate', recovery: {
    reason: 'REJECTED_EXPLORATION_QUESTIONS', activity: 'EXPLORE',
    rejectedQuestions: [{ text: 'A rejected question?', reason: 'UNKNOWN_TEST_INSIGHT' }], insightErrors: [], dispositionErrors: [],
  } }
  vi.stubGlobal('sessionStorage', { getItem: () => JSON.stringify(session) })
  const html = renderToStaticMarkup(createElement(ProblemV2Page, {
    language, welcome: 'Welcome', hint: 'Hint', aiSupportEnabled: true, getAccessToken: async () => '',
  }))
  expect(html).toContain('My preserved description.')
  expect(html).toContain(language === 'pl' ? 'Nie udało się przygotować poprawnego pytania do dalszej rozmowy.' : 'The next question could not be prepared correctly.')
  expect(html).toContain(language === 'pl' ? 'Spróbuj ponownie' : 'Retry')
  expect(html).not.toContain('A rejected question?')
})
