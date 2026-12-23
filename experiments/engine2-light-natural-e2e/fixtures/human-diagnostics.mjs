import { DemoAdapter } from '../../engine2-light-phase2b/transport.mjs';

// Synthetic DEMO only. Tests degraded diagnostics without captured user data or API.
export function humanDiagnosticsAdapter() {
  const demo = new DemoAdapter();
  return { async generate(body, options) {
    const response = await demo.generate(body, options), value = JSON.parse(response.content);
    if (options.role === 'classifier') value.items.push({ kind: 'unclassified', text: 'Prośba o poradę.', reason: 'DEMO: polecenie rozmowy.' });
    else {
      value.reply = 'DEMO: możesz wykonać dodatkową obserwację.';
      value.question = { invalid: true };
    }
    return { ...response, content: JSON.stringify(value) };
  } };
}
