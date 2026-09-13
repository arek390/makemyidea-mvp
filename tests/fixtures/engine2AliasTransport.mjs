import { buildEngine2StateAnalysisInput } from '../../src/lib/server/engine2StateAnalyzer.js'
import { buildEngine2ReferenceTransport, resolveEngine2ReferenceOutput } from '../../src/lib/server/engine2ReferenceCatalog.js'

// Existing domain fixtures remain canonical. Only provider mocks encode their response.
export const aliasCanonicalFixture = (output, input) => {
  const { catalog } = buildEngine2ReferenceTransport(buildEngine2StateAnalysisInput(input))
  return resolveEngine2ReferenceOutput(output, {
    resolve: (type, id) => catalog.alias(type, id) ?? id,
  }).output
}
