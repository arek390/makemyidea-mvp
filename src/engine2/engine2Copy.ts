export type Engine2Locale = 'pl' | 'en' | 'de'

export type Engine2V6Copy = {
  diagnostics: {
    aiUsageTitle: string
    sessionTitle: string
    calls: string
    input: string
    cachedInput: string
    output: string
    total: string
    cost: string
    costUnknown: string
    pricingStatus: string
    pricingIncomplete: string
    byOperation: string
    byUserTurn: string
    byModel: string
    providerCalls: string
  }
}

export const engine2V6Copy: Record<Engine2Locale, Engine2V6Copy> = {
  pl: {
    diagnostics: {
      aiUsageTitle: 'AI USAGE',
      sessionTitle: 'SESSION',
      calls: 'Calls',
      input: 'Input',
      cachedInput: 'Cached input',
      output: 'Output',
      total: 'Total',
      cost: 'Cost',
      costUnknown: 'unknown',
      pricingStatus: 'Pricing status',
      pricingIncomplete: 'incomplete',
      byOperation: 'BY OPERATION',
      byUserTurn: 'BY USER TURN',
      byModel: 'BY MODEL',
      providerCalls: 'PROVIDER CALLS',
    },
  },
  en: {
    diagnostics: {
      aiUsageTitle: 'AI USAGE',
      sessionTitle: 'SESSION',
      calls: 'Calls',
      input: 'Input',
      cachedInput: 'Cached input',
      output: 'Output',
      total: 'Total',
      cost: 'Cost',
      costUnknown: 'unknown',
      pricingStatus: 'Pricing status',
      pricingIncomplete: 'incomplete',
      byOperation: 'BY OPERATION',
      byUserTurn: 'BY USER TURN',
      byModel: 'BY MODEL',
      providerCalls: 'PROVIDER CALLS',
    },
  },
  de: {
    diagnostics: {
      aiUsageTitle: 'AI USAGE',
      sessionTitle: 'SESSION',
      calls: 'Calls',
      input: 'Input',
      cachedInput: 'Cached input',
      output: 'Output',
      total: 'Total',
      cost: 'Cost',
      costUnknown: 'unknown',
      pricingStatus: 'Pricing status',
      pricingIncomplete: 'incomplete',
      byOperation: 'BY OPERATION',
      byUserTurn: 'BY USER TURN',
      byModel: 'BY MODEL',
      providerCalls: 'PROVIDER CALLS',
    },
  },
}
