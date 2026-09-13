// Transport-only, request-local identities. Never persist this catalog in session state.
export const ENGINE2_REFERENCE_TYPES = Object.freeze({ finding: 'F', tension: 'T', message: 'M', question: 'Q' })

export const createEngine2ReferenceCatalog = (entitiesByType) => {
  const forward = new Map()
  const reverse = new Map()
  const aliasesByType = {}
  for (const [type, prefix] of Object.entries(ENGINE2_REFERENCE_TYPES)) {
    const ids = [...new Set((entitiesByType[type] || []).map((entity) => entity.id).filter(Boolean))].sort()
    aliasesByType[type] = ids.map((id, index) => {
      const alias = `${prefix}${index + 1}`
      forward.set(`${type}:${id}`, alias)
      reverse.set(alias, { type, id })
      return alias
    })
  }
  return {
    alias: (type, id) => forward.get(`${type}:${id}`) ?? null,
    resolve: (type, alias) => {
      const entry = typeof alias === 'string' ? reverse.get(alias) : null
      return entry?.type === type ? entry.id : null
    },
    diagnostics: { referenceCatalogSize: reverse.size, referenceAliasesByType: aliasesByType },
  }
}

// Explicit field ownership; adding an entity type does not enable arbitrary ID fields.
const referenceFields = {
  findingId: 'finding', findingIds: 'finding', groundedInFindingIds: 'finding',
  sourceFindingIds: 'finding', coreSideAFindingId: 'finding', coreSideBFindingId: 'finding',
  latestAcceptedFindingIds: 'finding',
  targetTensionId: 'tension', targetRef: 'tension',
  sourceMessageIds: 'message', evidenceMessageIds: 'message', answeredByMessageIds: 'message',
  sourceQuestionIds: 'question', evidenceQuestionIds: 'question', replyToQuestionId: 'question',
  explicitReplyToQuestionId: 'question',
}

export const engine2AliasResponseSchema = (schema, field = '') => {
  if (referenceFields[field] && schema.type !== 'null') {
    if (schema.type === 'array') return { ...schema, items: engine2AliasResponseSchema(schema.items, field) }
    return {
      ...schema,
      pattern: `^${ENGINE2_REFERENCE_TYPES[referenceFields[field]]}[1-9][0-9]*$`,
      description: `Request-local ${referenceFields[field]} alias from the input catalog; never a canonical backend ID.`,
    }
  }
  return {
    ...schema,
    ...(schema.properties ? { properties: Object.fromEntries(Object.entries(schema.properties).map(([key, child]) => [key, engine2AliasResponseSchema(child, key)])) } : {}),
    ...(schema.items ? { items: engine2AliasResponseSchema(schema.items) } : {}),
    ...(schema.anyOf ? { anyOf: schema.anyOf.map((child) => engine2AliasResponseSchema(child)) } : {}),
  }
}

const mapReferences = (value, map, path = '', failures = []) => {
  if (Array.isArray(value)) return value.map((entry, index) => mapReferences(entry, map, `${path}[${index}]`, failures))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    const type = referenceFields[key]
    if (!type) return [key, mapReferences(child, map, `${path}.${key}`, failures)]
    const convert = (ref, refPath) => {
      if (ref === null) return null
      const resolved = map(type, ref)
      if (resolved === null) failures.push({ path: refPath, alias: ref, expectedType: type })
      return resolved
    }
    return [key, Array.isArray(child)
      ? child.map((ref, index) => convert(ref, `${path}.${key}[${index}]`))
      : convert(child, `${path}.${key}`)]
  }))
}

export const buildEngine2ReferenceTransport = (input) => {
  const catalog = createEngine2ReferenceCatalog({
    finding: input.confirmedFindings, tension: input.canonicalTensions,
    message: input.conversation, question: input.questionHistory,
  })
  const entity = (value, type) => {
    // Identity tuples/pair keys embed canonical IDs. Their structured components remain available.
    const { identityKey: _identity, pairKey: _pair, ...rest } = value
    const mapped = mapReferences(rest, catalog.alias)
    return { ...mapped, id: catalog.alias(type, value.id) }
  }
  const { trialId: _trial, ...rest } = input
  const transport = mapReferences(rest, catalog.alias)
  for (const [field, type] of Object.entries({ confirmedFindings: 'finding', canonicalTensions: 'tension', conversation: 'message', questionHistory: 'question' })) {
    transport[field] = input[field].map((value) => entity(value, type))
  }
  transport.latestUserMessage = input.latestUserMessage ? entity(input.latestUserMessage, 'message') : null
  transport.referenceAliasesByType = catalog.diagnostics.referenceAliasesByType
  return { input: transport, catalog }
}

export const resolveEngine2ReferenceOutput = (output, catalog) => {
  const failures = []
  const resolved = mapReferences(output, catalog.resolve, 'stateAnalysis', failures)
  return { output: resolved, failures }
}

// Validate the structured-output subset used by the canonical contract before normalization.
// Keeping candidate checks separate permits isolation even when a mocked/provider response drifts.
export const validateEngine2StructuredValue = (value, schema, path = 'stateAnalysis') => {
  if (schema.anyOf) {
    const alternatives = schema.anyOf.map((child) => validateEngine2StructuredValue(value, child, path))
    return alternatives.some((errors) => !errors.length) ? [] : [`${path} does not match any allowed shape`, ...alternatives.flat()]
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type]
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  if (!types.includes(type)) return [`${path} must have type ${types.join('|')}`]
  const errors = []
  if (Object.hasOwn(schema, 'const') && value !== schema.const) errors.push(`${path} has invalid constant`)
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} has invalid enum value`)
  if (type === 'object') {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) errors.push(`${path}.${key} is required`)
    for (const [key, child] of Object.entries(value)) {
      if (schema.properties?.[key]) errors.push(...validateEngine2StructuredValue(child, schema.properties[key], `${path}.${key}`))
      else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not allowed`)
    }
  }
  if (type === 'array') {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) errors.push(`${path} has invalid item count`)
    value.forEach((child, index) => errors.push(...validateEngine2StructuredValue(child, schema.items, `${path}[${index}]`)))
  }
  if (type === 'string') {
    if (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity)) errors.push(`${path} has invalid length`)
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path} has invalid reference shape`)
  }
  return errors
}
