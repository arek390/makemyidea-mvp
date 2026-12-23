import fs from 'node:fs/promises';
import { DemoAdapter } from '../../engine2-light-phase2b/transport.mjs';

export async function partialAdviceAdapter() {
  const fixture = JSON.parse(await fs.readFile(new URL('./partial-advice.json', import.meta.url), 'utf8'));
  const demo = new DemoAdapter();
  const seen = new Set();
  return {
    async generate(body, options) {
      if (!seen.has(options.role)) {
        seen.add(options.role);
        const context = JSON.parse(options.request.messages[1].content);
        const raw = JSON.stringify(fixture[options.role]).replaceAll(fixture.originalMessageId, context.currentMessageId);
        return { model: body.model, content: raw };
      }
      return demo.generate(body, options);
    },
  };
}
