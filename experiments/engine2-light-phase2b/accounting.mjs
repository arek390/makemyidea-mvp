// Derived from durable messages, control turns and the call ledger; never semantic state.
export function interactionCounts(state, calls = []) {
  return { userTurns: state.messages.filter(m => m.role === 'user').length,
    controlEvents: state.phase2b.turns.filter(t => ['perspective_choice', 'discovery_control'].includes(t.kind)).length,
    // Reserved/unknown attempts retain a call slot; rejected reservations are not model calls.
    llmCalls: calls.filter(c => c.status !== 'blocked').length };
}

export function humanLimitReason(view, config) {
  const counts = interactionCounts(view.session, view.calls), limits = config.limits;
  if (config.maxTurns && counts.userTurns >= config.maxTurns) return 'TURN_LIMIT';
  if (counts.llmCalls >= limits.sessionCalls || counts.llmCalls >= limits.totalCalls) return 'LLM_CALL_LIMIT';
  const calls = view.calls.filter(c => c.status !== 'blocked');
  const spent = entries => entries.reduce((sum, c) => sum + (c.billed?.usd ?? c.reservationUsd), 0);
  if (spent(calls) >= limits.sessionUsd || spent(calls) >= limits.totalUsd
    || ['classifier', 'facilitator'].some(role => spent(calls.filter(c => c.role === role)) >= limits[`${role}Usd`])
    // A reservation may exceed the remaining funds before the nominal ceiling is reached.
    || view.session.phase2b.turns.at(-1)?.error === 'BUDGET_LIMIT') return 'BUDGET_LIMIT';
  return null;
}
