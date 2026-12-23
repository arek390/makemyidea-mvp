// Primary selection for the app and evals. Timeout fallback is isolated in the
// V2 facilitation transport and only applies when this selects gpt-6-astra.
export const getProblemV2FacilitatorModel = () => process.env.PROBLEM_V2_FACILITATOR_MODEL?.trim() || 'gpt-6-astra'
