import fs from 'node:fs'
import path from 'node:path'

const LOCAL_PRICING_ENV_KEYS = new Set([
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'FX_USD_PLN',
])

let localPricingEnvLoaded = false

const stripWrappingQuotes = (value) => {
  const trimmed = String(value || '').trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

const loadLocalEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) return
  const content = fs.readFileSync(filePath, 'utf8')
  for (const line of content.split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw || raw.startsWith('#')) continue
    const eqIndex = raw.indexOf('=')
    if (eqIndex <= 0) continue
    const key = raw.slice(0, eqIndex).trim()
    if (!LOCAL_PRICING_ENV_KEYS.has(key) || process.env[key] != null) continue
    process.env[key] = stripWrappingQuotes(raw.slice(eqIndex + 1))
  }
}

export const loadLocalOpenAIPricingEnv = ({ cwd = process.cwd(), force = false } = {}) => {
  if (localPricingEnvLoaded && !force) return
  loadLocalEnvFile(path.join(cwd, '.env'))
  loadLocalEnvFile(path.join(cwd, '.env.local'))
  localPricingEnvLoaded = true
}

loadLocalOpenAIPricingEnv()

const toNumber = (value) => {
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

const LOCAL_MODEL_PRICE_SNAPSHOTS = {
  'gpt-4.1-mini': {
    id: 'local-gpt-4.1-mini',
    model: 'gpt-4.1-mini',
    modality: 'text',
    input_price_per_1m_usd: 0.4,
    cached_input_price_per_1m_usd: 0.1,
    output_price_per_1m_usd: 1.6,
    source_label: 'local_openai_pricing_fallback',
  },
}

export const getLocalOpenAIModelPrice = (model, modality = 'text') => {
  const safeModel = String(model || '').trim()
  const safeModality = String(modality || 'text').trim() || 'text'
  const snapshot = LOCAL_MODEL_PRICE_SNAPSHOTS[safeModel]
  return snapshot && snapshot.modality === safeModality ? snapshot : null
}

export const resolveFxUsdPln = () => {
  const raw = Number(process.env.FX_USD_PLN || 0)
  return Number.isFinite(raw) && raw > 0 ? raw : 4.0
}

export const getActiveOpenAIModelPrice = async (supabaseAdmin, model, modality = 'text') => {
  const safeModel = String(model || '').trim()
  const safeModality = String(modality || 'text').trim() || 'text'
  if (!safeModel) return null
  const { data, error } = await supabaseAdmin
    .schema('public')
    .from('openai_model_price_snapshots')
    .select('*')
    .eq('model', safeModel)
    .eq('modality', safeModality)
    .eq('is_active', true)
    .order('effective_from', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('[openai-pricing] active snapshot query failed', {
      model: safeModel,
      modality: safeModality,
      message: error.message ?? null,
    })
    return null
  }
  if (!data) {
    console.warn('[openai-pricing] active snapshot missing', {
      model: safeModel,
      modality: safeModality,
    })
    return getLocalOpenAIModelPrice(safeModel, safeModality)
  }
  return data
}

export const calculateOpenAIUsageCostFromSnapshot = (
  snapshot,
  { tokensInput = 0, tokensCachedInput = 0, tokensOutput = 0, fxUsdPln }
) => {
  const resolvedFx = toNumber(fxUsdPln) ?? resolveFxUsdPln()
  const input = Number.isFinite(Number(tokensInput)) ? Math.max(0, Math.trunc(Number(tokensInput))) : 0
  const cachedInput = Number.isFinite(Number(tokensCachedInput))
    ? Math.max(0, Math.trunc(Number(tokensCachedInput)))
    : 0
  const output = Number.isFinite(Number(tokensOutput)) ? Math.max(0, Math.trunc(Number(tokensOutput))) : 0
  const inputPrice = toNumber(snapshot?.input_price_per_1m_usd) ?? 0
  const cachedInputPrice = toNumber(snapshot?.cached_input_price_per_1m_usd) ?? 0
  const outputPrice = toNumber(snapshot?.output_price_per_1m_usd) ?? 0
  const usageCostUsd =
    (input / 1_000_000) * inputPrice +
    (cachedInput / 1_000_000) * cachedInputPrice +
    (output / 1_000_000) * outputPrice
  return {
    costUsd: usageCostUsd,
    costPln: usageCostUsd * resolvedFx,
    pricingStatus: 'priced',
    pricingSnapshotId: snapshot.id ?? null,
    pricingSource: snapshot.source_label ?? null,
    price_input_per_1m_usd_used: snapshot?.input_price_per_1m_usd ?? null,
    price_cached_input_per_1m_usd_used: snapshot?.cached_input_price_per_1m_usd ?? null,
    price_output_per_1m_usd_used: snapshot?.output_price_per_1m_usd ?? null,
    fx_usd_pln: resolvedFx,
  }
}

export const calculateOpenAIUsageCost = async (
  supabaseAdmin,
  { model, modality = 'text', tokensInput = 0, tokensCachedInput = 0, tokensOutput = 0, fxUsdPln }
) => {
  const detailed = await calculateOpenAIUsageCostDetailed(supabaseAdmin, {
    model,
    modality,
    tokensInput,
    tokensCachedInput,
    tokensOutput,
    fxUsdPln,
  })
  const usageCostUsd = detailed.costUsd ?? 0
  return {
    usage_cost_usd: usageCostUsd,
    usage_cost_pln: usageCostUsd * detailed.fx_usd_pln,
    pricing_snapshot_id: detailed.pricingSnapshotId,
    pricing_source: detailed.pricingSource,
    price_input_per_1m_usd_used: detailed.price_input_per_1m_usd_used,
    price_cached_input_per_1m_usd_used: detailed.price_cached_input_per_1m_usd_used,
    price_output_per_1m_usd_used: detailed.price_output_per_1m_usd_used,
    fx_usd_pln: detailed.fx_usd_pln,
  }
}

export const calculateOpenAIUsageCostDetailed = async (
  supabaseAdmin,
  { model, modality = 'text', tokensInput = 0, tokensCachedInput = 0, tokensOutput = 0, fxUsdPln }
) => {
  const snapshot = await getActiveOpenAIModelPrice(supabaseAdmin, model, modality)
  const resolvedFx = toNumber(fxUsdPln) ?? resolveFxUsdPln()
  if (!snapshot) {
    return {
      costUsd: null,
      costPln: null,
      pricingStatus: 'missing',
      pricingSnapshotId: null,
      pricingSource: 'missing_snapshot',
      price_input_per_1m_usd_used: null,
      price_cached_input_per_1m_usd_used: null,
      price_output_per_1m_usd_used: null,
      fx_usd_pln: resolvedFx,
    }
  }
  return calculateOpenAIUsageCostFromSnapshot(snapshot, {
    tokensInput,
    tokensCachedInput,
    tokensOutput,
    fxUsdPln: resolvedFx,
  })
}
