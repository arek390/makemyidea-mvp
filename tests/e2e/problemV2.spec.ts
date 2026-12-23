import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { ProblemV2Session } from '../../src/makemyproblem-v2/types'
import { createProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

const problemUrl = 'http://makemyproblem.localhost:5173/engine_2'

test('exploration rejection shows a persistent explanation and resumes through explicit retry', async ({ page }) => {
  const initial = createProblemV2Session('pl')
  const createdAt = '2026-10-09T10:00:00Z'
  initial.messages = [{ id: 'u1', role: 'user', content: 'Potrzebuję pomiaru siły osiowej.', createdAt, replyToQuestionId: null }]
  initial.questions = [{ id: 'q1', text: 'Jaki jest zakres pomiaru?', status: 'answered', createdAt }]
  initial.currentQuestionIds = ['q1']
  initial.pendingOperation = { operation: 'facilitate', recovery: {
    reason: 'REJECTED_EXPLORATION_QUESTIONS', activity: 'EXPLORE',
    rejectedQuestions: [{ text: 'Czy wynik wraca?', reason: 'UNKNOWN_TEST_INSIGHT' }], insightErrors: ['UNKNOWN_INSIGHT'], dispositionErrors: [],
  } }
  await page.addInitScript((initial) => {
    localStorage.setItem('ui-language', 'Polish')
    if (!sessionStorage.getItem('makemyproblem.v2.session.v1')) sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify(initial))
  }, initial)
  let retries = 0
  await page.route('**/api/problem_v2', async (route) => {
    const body = route.request().postDataJSON()
    expect(body.action).toBe('retry')
    expect(body.session.pendingOperation).toEqual(initial.pendingOperation)
    retries++
    const session = body.session
    const question = { id: 'q2', text: 'Czy wynik wraca po poluzowaniu?', status: 'open', createdAt }
    session.questions.push(question)
    session.currentQuestionIds = ['q2', 'q1']
    session.messages.push({ id: 'a1', role: 'assistant', content: question.text, createdAt, replyToQuestionId: null })
    session.pendingOperation = null
    await route.fulfill({ json: { ok: true, error: null, session } })
  })
  await page.goto(problemUrl)
  const notice = page.getByText('Nie udało się przygotować poprawnego pytania do dalszej rozmowy.', { exact: false })
  await expect(notice).toBeVisible()
  await page.reload()
  await expect(notice).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toBeDisabled()
  await page.getByRole('button', { name: 'Spróbuj ponownie', exact: true }).click()
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toBeEnabled()
  expect(retries).toBe(1)
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('makemyproblem.v2.session.v1')!))
  expect(stored.messages.map(({ id }) => id)).toEqual(['u1', 'a1'])
  expect(stored.questions.map(({ id, status }) => ({ id, status }))).toEqual([{ id: 'q1', status: 'answered' }, { id: 'q2', status: 'open' }])
  expect(stored.pendingOperation).toBeNull()
})

test('facilitator failure survives reload and retry resumes without duplicate cards or messages', async ({ page }) => {
  const initial = createProblemV2Session('pl')
  const createdAt = '2026-10-09T10:00:00Z'
  initial.messages = [{ id: 'u1', role: 'user', content: 'Potrzebuję pomiaru siły osiowej.', createdAt, replyToQuestionId: null }]
  initial.interpretations = [{ id: 'i1', sourceMessageId: 'u1', text: 'Potrzebujesz pomiaru siły osiowej.', status: 'pending' }]
  initial.questions = [{ id: 'q1', text: 'Jaki jest zakres pomiaru?', status: 'open', createdAt }]
  initial.currentQuestionIds = ['q1']
  await page.addInitScript((initial) => {
    localStorage.setItem('ui-language', 'Polish')
    localStorage.setItem('makemyproblem-landing-language', 'pl')
    if (!sessionStorage.getItem('makemyproblem.v2.session.v1')) sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify(initial))
  }, initial)
  const actions: string[] = []
  await page.route('**/api/problem_v2', async (route) => {
    const body = route.request().postDataJSON()
    actions.push(body.action)
    const session = body.session
    if (body.action === 'decide') {
      session.interpretations[0].status = 'confirmed'
      session.pendingOperation = { operation: 'facilitate' }
      await route.fulfill({ json: { ok: false, error: 'TIMEOUT', session } })
    } else {
      expect(body.action).toBe('retry')
      expect(session.pendingOperation).toEqual({ operation: 'facilitate' })
      expect(session.interpretations[0].status).toBe('confirmed')
      const question = { id: 'q2', text: 'Jak zmienia się siła podczas dokręcania?', status: 'open', createdAt }
      session.questions.push(question)
      session.currentQuestionIds.push(question.id)
      session.messages.push({ id: 'a1', role: 'assistant', content: question.text, createdAt, replyToQuestionId: null })
      session.pendingOperation = null
      await route.fulfill({ json: { ok: true, error: null, session } })
    }
  })
  await page.goto(problemUrl)
  await page.getByRole('button', { name: 'Akceptuj', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Spróbuj ponownie', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toBeDisabled()
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('makemyproblem.v2.session.v1')!).pendingOperation?.operation)).toBe('facilitate')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Akceptuj', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('pv2-question')).toHaveCount(1)
  await page.getByRole('button', { name: 'Spróbuj ponownie', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toBeEnabled()
  await expect(page.getByTestId('pv2-question')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Spróbuj ponownie', exact: true })).toHaveCount(0)
  expect(actions).toEqual(['decide', 'retry'])
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('makemyproblem.v2.session.v1')!))
  expect(stored.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
  expect(stored.interpretations).toHaveLength(1)
  expect(stored.pendingOperation).toBeNull()
})

for (const questionCount of [1, 2, 3]) {
  test(`MakeMyProblem V2: confirmation, ${questionCount} questions, reply and diagnostics`, async ({ page }) => {
    let legacyRequests = 0
    let facilitatorRuns = 0
    let answerReplyId: string | null = null
    const submittedReplyIds: (string | null)[] = []
    await page.addInitScript(() => {
      localStorage.setItem('ui-language', 'Polish')
      localStorage.setItem('makemyproblem-landing-language', 'pl')
      // Old browser data must never become V2 context.
      localStorage.setItem('engine2.session.v6', JSON.stringify({ messages: [{ content: 'OLD ENGINE STATE' }] }))
    })
    await page.route('**/api/engine_2**', async (route) => {
      legacyRequests += 1
      await route.fulfill({ json: { ok: false } })
    })
    await page.route('**/api/problem_v2', async (route) => {
      const body = route.request().postDataJSON()
      const session: ProblemV2Session = body.session || {
        schemaVersion: 2, migrationNotice: null, id: randomUUID(), language: 'pl', messages: [], interpretations: [], questions: [], contradictions: [], supersessions: [], inconsistencies: [], exploredAreas: [],
        currentQuestionIds: [], pendingOperation: null,
        aiUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0 },
      }
      let facilitatorCall = null
      let backendResult = null
      if (body.action === 'message') {
        submittedReplyIds.push(body.replyToQuestionId)
        const message = { id: randomUUID(), role: 'user' as const, content: body.content, replyToQuestionId: body.replyToQuestionId, createdAt: new Date().toISOString() }
        session.messages.push(message)
        session.interpretations.push({ id: randomUUID(), text: 'Zachowujemy kompatybilność.', sourceMessageId: message.id, status: 'pending' })
        if (body.replyToQuestionId) {
          answerReplyId = body.replyToQuestionId
          session.questions.find((q) => q.id === answerReplyId)!.status = 'answered'
        }
      } else if (body.action === 'decide') {
        const item = session.interpretations.find((i) => i.id === body.interpretationId)!
        item.status = body.decision === 'reject' ? 'rejected' : 'confirmed'
        if (body.decision === 'change') item.text = body.text
        if (!session.interpretations.some((i) => i.status === 'pending')) {
          facilitatorRuns += 1
          const context = {
            conversation: session.messages.map((m) => ({ role: m.role, content: m.content, replyToQuestion: session.questions.find((q) => q.id === m.replyToQuestionId)?.text || null })),
            confirmedInterpretations: session.interpretations.filter((i) => i.status === 'confirmed').map(({ text }) => ({ text })),
            currentQuestions: session.questions.filter((q) => session.currentQuestionIds.includes(q.id)).map(({ text, status }) => ({ text, status })),
            questionHistory: session.questions.filter((q) => !session.currentQuestionIds.includes(q.id)).map(({ text, status }) => ({ text, status })),
            exploredAreas: session.exploredAreas,
          }
          const questions = Array.from({ length: questionCount }, (_, i) => ({ id: randomUUID(), text: facilitatorRuns === 1 ? `Co może się zmienić w elemencie ${i + 1}?` : `Jak sprawdzisz zmianę ${i + 1}?`, status: 'open' as const, createdAt: new Date().toISOString() }))
          session.questions.forEach((question) => { if (question.status === 'open') question.status = 'retired' })
          session.questions.push(...questions)
          session.currentQuestionIds = questions.map((q) => q.id)
          session.messages.push({ id: randomUUID(), role: 'assistant', content: questions.map((q) => q.text).join('\n\n'), createdAt: new Date().toISOString() })
          facilitatorCall = {
            operation: 'problem_v2_facilitate', model: 'gpt-4.1-mini', inputTokens: 150, outputTokens: 50,
            costUsd: 0.0001, latencyMs: 42, success: true, error: null, context,
            rawOutput: JSON.stringify({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: questions.map(({ text }) => ({ text })), exploredAreas: [] }),
          }
          backendResult = { questionsGenerated: questionCount, questionsApplied: questionCount, contradictionCandidates: [], contradictionsAdmitted: 0, admittedIds: [], rejectedContradictions: [], relationErrors: [], validationErrors: [] }
        }
      }
      session.aiUsage.totalTokens += 200
      session.aiUsage.totalCostUsd += 0.0001
      await route.fulfill({ json: { ok: true, error: null, session, diagnostics: {
        semanticPath: 'makemyproblem_v2', legacySemanticFunctionsCalled: [], facilitatorCall, interpreterCall: null, backendResult,
      } } })
    })

    await page.goto(problemUrl)
    await expect(page.getByTestId('problem-v2')).toBeVisible()
    await expect(page.getByAltText('MakeMyProblem.Work')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Cennik', exact: true })).toHaveAttribute('href', '/pl#pricing')
    await expect(page.getByText('OLD ENGINE STATE')).toHaveCount(0)
    await page.getByRole('textbox', { name: 'Twoja wiadomość' }).fill('Potrzebujemy kompatybilności i zmian.')
    await page.getByRole('button', { name: 'Wyślij', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Akceptuj', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toBeDisabled()
    expect(facilitatorRuns).toBe(0)
    await page.getByRole('button', { name: 'Akceptuj', exact: true }).click()
    await expect(page.getByTestId('pv2-question')).toHaveCount(questionCount)
    expect(facilitatorRuns).toBe(1)
    await expect(page.getByLabel('AI usage')).toContainText('400 tokenów · $0.0002')
    const picker = page.getByRole('combobox', { name: 'Na które pytanie odpowiadasz?' })
    await expect(picker).toHaveValue('')
    await page.getByRole('button', { name: 'Odpowiedz', exact: true }).first().click()
    await expect(page.getByText('Odpowiadasz na:')).toBeVisible()
    await expect(picker).not.toHaveValue('')
    await picker.selectOption({ label: `Co może się zmienić w elemencie ${questionCount}?` })
    const selectedId = await picker.inputValue()
    await expect(page.getByTestId('pv2-question').nth(questionCount - 1).getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('textbox', { name: 'Twoja wiadomość' }).fill('Może zmienić się kolor.')
    await page.getByRole('button', { name: 'Wyślij', exact: true }).click()
    await expect(page.getByText('Odpowiedź na:')).toBeVisible()
    expect(answerReplyId).toBe(selectedId)
    await page.getByRole('button', { name: 'Zmień', exact: true }).click()
    await page.getByRole('textbox', { name: 'Zmień interpretację' }).fill('Kolor może się zmienić.')
    await page.getByRole('button', { name: 'Zapisz', exact: true }).click()
    await expect(page.getByTestId('pv2-question')).toHaveCount(questionCount)
    await expect(page.getByRole('complementary').getByText('Kolor może się zmienić.', { exact: true })).toBeVisible()
    await expect(picker).toHaveValue('')
    await page.getByRole('button', { name: 'Diagnostyka', exact: true }).click()
    const diagnostics = page.getByRole('region', { name: 'Diagnostyka V2' })
    await expect(diagnostics).toContainText('semanticPath=makemyproblem_v2')
    await expect(diagnostics).toContainText('legacySemanticFunctionsCalled=[]')
    await diagnostics.getByText('Context sent to LLM', { exact: true }).click()
    await expect(diagnostics).toContainText('Potrzebujemy kompatybilności i zmian.')
    await expect(diagnostics).toContainText('Może zmienić się kolor.')
    await diagnostics.getByText('Raw LLM output', { exact: true }).click()
    await expect(diagnostics).toContainText('"contradictions":[]')
    await expect(diagnostics).toContainText(`"questionsApplied": ${questionCount}`)
    await diagnostics.getByRole('button', { name: 'Wyczyść diagnostykę', exact: true }).click()
    await expect(diagnostics).not.toContainText('problem_v2_facilitate')
    await expect(page.getByTestId('pv2-question')).toHaveCount(questionCount)
    await page.reload()
    await expect(page.getByTestId('pv2-question')).toHaveCount(questionCount)
    await picker.selectOption({ index: 1 })
    await page.getByRole('textbox', { name: 'Twoja wiadomość' }).fill('Dodatkowo termin wdrożenia to maj.')
    await page.locator('.pv2-selected-question').getByRole('button', { name: 'Anuluj', exact: true }).click()
    await expect(picker).toHaveValue('')
    await expect(page.locator('.pv2-selected-question')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Twoja wiadomość' })).toHaveValue('Dodatkowo termin wdrożenia to maj.')
    await page.getByRole('button', { name: 'Wyślij', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Akceptuj', exact: true })).toBeVisible()
    expect(submittedReplyIds).toEqual([null, selectedId, null])
    expect(legacyRequests).toBe(0)
  })
}

test('MakeMyIdea retains its existing route', async ({ page }) => {
  await page.goto('/engine_2')
  await expect(page.getByTestId('public-engine-preview')).toBeVisible()
  await expect(page.getByTestId('problem-v2')).toHaveCount(0)
  await expect(page.locator('.engine2-chat-panel')).toBeVisible()
})

test('shows evidence currentness and unresolved information separately from interpretation cards', async ({ page }) => {
  const createdAt = '2026-09-26T10:00:00Z'
  await page.addInitScript(({ createdAt }) => {
    localStorage.setItem('ui-language', 'Polish')
    const first = { messageId: 'u1', quote: 'Operator musi zgłosić problem.' }
    const second = { messageId: 'u1', quote: 'Obecny proces uniemożliwia zgłoszenie.' }
    sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify({
      schemaVersion: 2, migrationNotice: null, id: 'session', language: 'pl',
      messages: [{ id: 'u1', role: 'user', content: `${first.quote} ${second.quote}`, createdAt }],
      interpretations: [], questions: [], currentQuestionIds: [], pendingOperation: null,
      contradictions: [
        { id: 'c1', sideA: first.quote, sideB: second.quote, reason: 'Proces blokuje wymagane zgłoszenie.', evidenceForSideA: [first], evidenceForSideB: [second], createdAt, current: false },
      ],
      supersessions: [],
      inconsistencies: [{ id: 'issue', sources: [first, second], question: 'Który opis obecnego procesu jest aktualny?', createdAt, resolution: null }],
      exploredAreas: [], aiUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0 },
    }))
  }, { createdAt })
  await page.goto(problemUrl)
  await expect(page.getByRole('heading', { name: 'Sprzeczności', exact: true })).toBeVisible()
  await expect(page.getByText('Historyczna — dowody zastąpione lub sporne')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Informacje do wyjaśnienia', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Diagnostyka', exact: true }).click()
  await page.getByText('Contradiction evidence and currentness', { exact: true }).click()
  await expect(page.getByRole('region', { name: 'Diagnostyka V2' })).toContainText('"messageId": "u1"')
})

test('keeps old conversation visible without displaying unsupported hypotheses as contradictions', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ui-language', 'Polish')
    sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify({
      id: 'old', language: 'pl', messages: [{ id: 'm1', role: 'user', content: 'Moja zachowana rozmowa.', createdAt: '2026-09-26' }],
      interpretations: [], questions: [], currentQuestionIds: [], pendingOperation: null,
      tensions: [{ id: 't1', sideA: 'UNSUPPORTED_OLD_HYPOTHESIS', sideB: 'Invented cost', reason: 'Guess' }],
      aiUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0 },
    }))
  })
  await page.goto(problemUrl)
  await expect(page.getByText('Moja zachowana rozmowa.', { exact: true })).toBeVisible()
  await expect(page.getByText('UNSUPPORTED_OLD_HYPOTHESIS')).toHaveCount(0)
  await expect(page.getByText('Zachowano rozmowę. Dawne hipotezy napięć nie są traktowane jako udokumentowane sprzeczności.')).toBeVisible()
})

test('offers consistency verification first for reply, preserves order on reload, and excludes historical open questions', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ui-language', 'Polish')
    const createdAt = '2026-09-26T10:00:00Z'
    const question = 'Jaka jest maksymalna temperatura pracy: 80°C czy 120°C?'
    sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify({
      schemaVersion: 2, migrationNotice: null, id: 'session', language: 'pl',
      messages: ['80°C', '120°C'].map((value, i) => ({ id: `u${i}`, role: 'user', content: `Maksymalna temperatura pracy wynosi ${value}.`, createdAt })),
      interpretations: [], contradictions: [], supersessions: [], exploredAreas: [], pendingOperation: null,
      inconsistencies: [{ id: 'temperature', sources: [{ messageId: 'u0', quote: 'Maksymalna temperatura pracy wynosi 80°C.' }, { messageId: 'u1', quote: 'Maksymalna temperatura pracy wynosi 120°C.' }], question, createdAt, resolution: null }],
      questions: [
        { id: 'old', text: 'Czy można zautomatyzować kontrolę?', status: 'open', createdAt },
        { id: 'explore', text: 'Jak długo trwa nagrzewanie?', status: 'open', createdAt },
        { id: 'verify', text: question, status: 'open', inconsistencyId: 'temperature', createdAt },
      ],
      currentQuestionIds: ['verify', 'explore'],
      aiUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0 },
    }))
  })
  await page.goto(problemUrl)
  await expect(page.getByTestId('pv2-question').first()).toContainText('80°C czy 120°C?')
  await expect(page.getByTestId('pv2-question')).toHaveCount(2)
  await page.getByTestId('pv2-question').first().getByRole('button', { name: 'Odpowiedz', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Na które pytanie odpowiadasz?' })).toHaveValue('verify')
  await page.getByRole('button', { name: 'Diagnostyka', exact: true }).click()
  const diagnostics = page.getByRole('region', { name: 'Diagnostyka V2' })
  await expect(diagnostics).toContainText('"questionsOpen": 2')
  await diagnostics.getByText('Question lifecycle and verification', { exact: true }).click()
  await expect(diagnostics).toContainText('"status": "retired"')
  await expect(diagnostics).toContainText('"inconsistencyId": "temperature"')
  await page.reload()
  await expect(page.getByTestId('pv2-question').first()).toContainText('80°C czy 120°C?')
})

test('shows anchored importance and Action Plan input diagnostics with persistent numeric reply linkage', async ({ page }) => {
  const createdAt = '2026-09-26T12:00:00Z'
  const contextEvidence = [{ messageId: 'u1', quote: 'I need to assess candidate interaction with engineers.' }]
  const state = {
    schemaVersion: 3, migrationNotice: null, id: 'inputs-browser', language: 'pl',
    messages: [{ id: 'u1', role: 'user', kind: 'substantive', content: contextEvidence[0].quote, createdAt }],
    interpretations: [], contradictions: [], supersessions: [], inconsistencies: [], exploredAreas: [], pendingOperation: null,
    actionPlanDirections: [{ id: 'direction', statement: 'Assess candidate interaction before hiring', contextEvidence, importanceEvidence: [], status: 'candidate', decisionReason: null, createdAt }],
    actionPlanInputs: [], inputCollection: { status: 'collecting', reason: null },
    questions: [{ id: 'importance', text: 'Na ile ta ocena pomoże Ci wybrać?\n\n1 = nie wpłynie na wybór\n10 = będzie kluczowa dla wyboru', status: 'open', createdAt,
      importanceConfirmation: { directionId: 'direction', anchor1: 'nie wpłynie na wybór', anchor10: 'będzie kluczowa dla wyboru' } }],
    currentQuestionIds: ['importance'], aiUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0 },
  }
  await page.addInitScript((session) => {
    localStorage.setItem('ui-language', 'Polish')
    sessionStorage.setItem('makemyproblem.v2.session.v1', JSON.stringify(session))
  }, state)
  let replyId = null
  await page.route('**/api/problem_v2', async (route) => {
    const body = route.request().postDataJSON()
    replyId = body.replyToQuestionId
    const next = body.session
    next.messages.push({ id: 'answer', role: 'user', kind: 'substantive', content: body.content, replyToQuestionId: replyId, createdAt })
    next.questions[0].status = 'answered'
    next.actionPlanDirections[0] = { ...next.actionPlanDirections[0], status: 'confirmed', importanceEvidence: [{ messageId: 'answer', quote: '8' }], decisionReason: 'The linked answer supports significance.' }
    next.actionPlanInputs = [{ id: 'input', statement: state.actionPlanDirections[0].statement, sources: [{ kind: 'confirmed_direction', sourceId: 'direction' }], createdAt }]
    await route.fulfill({ json: { ok: true, error: null, session: next, diagnostics: {
      actionPlan: { currentDistinctInputCount: 1, countFinal: true, inputCollection: next.inputCollection, eligibleSources: next.actionPlanInputs[0].sources, unorganizedSources: [], organizationReason: null,
        directions: [{ ...next.actionPlanDirections[0], pendingQuestionIds: [] }], inputs: [{ ...next.actionPlanInputs[0], current: true, sources: [{ ...next.actionPlanInputs[0].sources[0], eligible: true, reasons: [] }] }] },
      interpreterKind: 'substantive', backendResult: { actionPlan: { events: [{ type: 'confirmed', directionId: 'direction' }], errors: [] } },
    } } })
  })
  await page.goto(problemUrl)
  await expect(page.getByTestId('pv2-question')).toContainText('1 = nie wpłynie na wybór')
  await expect(page.getByTestId('pv2-question')).toContainText('10 = będzie kluczowa dla wyboru')
  await page.getByRole('button', { name: 'Diagnostyka', exact: true }).click()
  const diagnostics = page.getByTestId('pv2-action-plan-diagnostics')
  await expect(diagnostics).toContainText('Pending importance: importance')
  await page.getByTestId('pv2-question').getByRole('button', { name: 'Odpowiedz', exact: true }).click()
  await page.getByRole('textbox', { name: 'Twoja wiadomość' }).fill('8')
  await page.getByRole('button', { name: 'Wyślij', exact: true }).click()
  await expect(diagnostics).toContainText('Aktualne różne aspekty: 1')
  await expect(diagnostics).toContainText('confirmed_direction: direction')
  await expect(diagnostics).not.toContainText('Pending importance:')
  expect(replyId).toBe('importance')
  await page.reload()
  await page.getByRole('button', { name: 'Diagnostyka', exact: true }).click()
  await expect(diagnostics).toContainText('The linked answer supports significance.')
  await expect(diagnostics).toContainText('answer: “8”')
})
