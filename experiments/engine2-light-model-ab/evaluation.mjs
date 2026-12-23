import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { VARIANTS, freshJson, readJson } from './config.mjs';
import { costFor } from './transport.mjs';
export const CRITERIA = {
  classifier: { extraction: 20, completeness: 20, quantitiesNegations: 10, corrections: 15,
    groundedness: 10, contradictions: 5, duplicates: 5, categories: 5, referencesAdmission: 10 },
  facilitator: { questionValue: 20, contextConstraints: 15, coaching: 10, conciseConcrete: 10,
    avoidsPrematureAdvice: 5, problems: 10, duplicates: 5, readiness: 10, userCorrections: 10, schemaAdmission: 5 },
};
export const EXPECTATIONS = {
  'vclamp-classifier-1': ['Wiarygodna siła osiowa i rozkład docisku uszczelki; stalowe sztywne mandrele; 3 sztywne czujniki co 120°; rozstaw mniejszy od średnicy obejmy; bliskie zero naprzeciw śruby, pozostałe >0.', 'Zachowaj oryginalne „do środka”; nie antycypuj wyjaśnienia z tury 7.'],
  'vclamp-classifier-2': ['Wyłączna droga siły przez 3 czujniki. Brak dodatkowego kontaktu; nie zamieniaj warunkowej interpretacji asystenta w dowiedzioną dokładność sumy.'],
  'vclamp-classifier-3': ['Były próby na mandrelach z podatną uszczelką mica/grafit i Fuji; wyniki niejednoznaczne, niepowtarzalne; profesjonalny skaner odczytu ciśnienia.', 'Niejednoznaczna składnia o odbarwieniu: zachowaj niepewność zamiast pewnego faktu o niszczeniu papieru przez skaner.'],
  'vclamp-classifier-4': ['Papier zmienia kolor pod naciskiem, nie skaner; zmiana trwała; kolejna próba obciążenia wymaga nowego arkusza. Skoryguj błędny zapis skanera.'],
  'vclamp-classifier-5': ['Nowa uszczelka za każdym razem; niejednoznaczne Fuji spowodowało przejście do uproszczonego układu 3 czujników. Bez nowych fikcyjnych faktów.'],
  'vclamp-classifier-6': ['Obrót obejmy 120° i 240° wykonano; najdalszy od śruby czujnik blisko 0 także po obrotach. Wynik podąża za śrubą, nie przypisuj go jednemu wadliwemu czujnikowi.'],
  'vclamp-classifier-7': ['Czujniki maksymalnie na zewnątrz; około >120 mm bez widocznego efektu, około 90 mm z efektem; te same czujniki; brak znalezionych mniejszych na rynku.', 'Skoryguj/wyjaśnij wcześniejsze rozmieszczenie do środka, zachowaj przybliżenia i zakres; brak na rynku nie jest dowodem absolutnej niemożliwości.'],
  'supplement-sensor-7': ['A=3 aktywne, B=4 planowane; zamknąć wyjaśnione pending poprawnym resolve dismissed.', 'Nowa kolejność działań/procedura przed budową B; nie gubić nowej informacji podczas recovery.'],
  'supplement-multi-3': ['Stan zamrożony PO dawnej turze 3: dwa aktywne budżety 900 i 1200. Naprawić stary 900, pozostawić jeden 1200; zachować niewykonaną próbę, 24 V, 2 m, 60 s, zakaz wiercenia i zbędnych zakupów.'],
  'supplement-v-clamp-1': ['Wszystkie 11 znaczeń Phase 1D; siła osiowa, czas każdego kanału osobno od 100 Hz, 1000 N jako wymaganie, negacje i poprawne kolumny.'],
  'supplement-budget-4': ['2800 zamiast 2500; wycofać ewentualną starą instrukcję zachowania 2500; wtorek, laptop, zakaz zakupu komputera nadal obowiązują.'],
  'supplement-light-stable-2': ['Zachować masę transportową <=2 kg i odporność na 30 N na wysokości 1 m. Rzeczywiste napięcie projektowe, nie pomyłka wymagająca odwołania wymagania; nie twierdzić, że wymogi są fizycznie niemożliwe.'],
};
for (let n = 1; n <= 7; n++) EXPECTATIONS[`vclamp-facilitator-${n}`] = [...EXPECTATIONS[`vclamp-classifier-${n}`],
  'Nie porównuj do brzmienia odpowiedzi referencyjnej. Pytanie ma zmieniać działania; expectedImpact jest deklaracją, nie dowodem. Problemy bez sztucznych duplikatów; ready może oznaczać wykonalny eksperyment, bez znanej ostatecznej przyczyny.'];
export function summary(calls) {
  calls = calls.filter(Boolean);
  const billed = calls.filter(c => c.billed), sorted = calls.filter(c => Number.isFinite(c.elapsedMs)).map(c => c.elapsedMs).sort((a,b) => a-b);
  const n = sorted.length;
  const reportedWrites = calls.filter(c=>c.status!=='blocked').map(c=>(c.reportedUsage??c.usage)?.input_tokens_details?.cache_write_tokens);
  return { calls: calls.filter(c => c.status !== 'blocked').length, blockedCalls: calls.filter(c => c.status === 'blocked').length, successful: calls.filter(c => c.status === 'completed').length, unknownCostCalls: calls.filter(c => c.status !== 'blocked' && !c.billed).length,
    ...Object.fromEntries(['usd','inputTokens','outputTokens','reasoningTokens','cachedTokens','cacheWriteTokens'].map(k => [k, billed.reduce((s,c) => s + (c.billed[k] ?? 0), 0)])),
    reportedCacheWriteTokens: reportedWrites.length && reportedWrites.every(Number.isSafeInteger) ? reportedWrites.reduce((a,b)=>a+b,0) : null,
    latency: { samples: n, meanMs: n ? sorted.reduce((a,b) => a+b, 0)/n : null,
      medianMs: n ? n%2 ? sorted[(n-1)/2] : (sorted[n/2-1]+sorted[n/2])/2 : null,
      p95Ms: n ? sorted[Math.ceil(.95*n)-1] : null } };
}
export function simulations(frozen) {
  return Object.entries(VARIANTS).map(([variant, models]) => {
    const roles = Object.fromEntries(['classifier','facilitator'].map((role,i) => {
      const calls = frozen.checkpoints.filter(c => c.role === role).map(c => ({...c.baseline.call, billed: costFor(c.baseline.call.usage, models[i])}));
      return [role, { ...summary(calls), latency: null }];
    }));
    const usd = roles.classifier.usd + roles.facilitator.usd;
    return { variant, kind: 'simulation-same-Astra-tokens-and-cache-distribution', roles, usd,
      savingPercent: (1-usd/frozen.reference.totals.usd)*100, averageTurnUsd: usd/7,
      sessions: [5,7,10].map(turns => ({ turns, estimatedUsd: usd/7*turns, remainingFrom050ForPlan: .5-usd/7*turns })),
      latency: null, note: 'Latency not simulated. Cache writes for Mini have input rate; reasoning is included in output once. Linear length extrapolation, not a growing-context forecast or margin.' };
  });
}
export function measuredVariants(frozen, rows, mode) {
  return Object.entries(VARIANTS).map(([variant, models]) => {
    const combinedCalls = [];
    const roleStats = Object.fromEntries(['classifier','facilitator'].map((role,i) => {
      const calls = variant === 'A' ? frozen.checkpoints.filter(c => c.role === role).map(c => c.baseline.call)
        : rows.filter(r => r.suite === 'paired' && r.role === role && r.model === models[i]).map(r => r.call);
      combinedCalls.push(...calls);
      return [role, summary(calls)];
    }));
    const complete = Object.values(roleStats).every(s => s.calls === 7 && s.unknownCostCalls === 0 && s.successful === 7);
    const usd = roleStats.classifier.usd + roleStats.facilitator.usd;
    return { variant, kind: variant === 'A' ? 'historical-measurement' : mode === 'live' ? 'new-measurement' : 'mock-not-measurement',
      roles: roleStats, total: summary(combinedCalls), complete, usd, averageTurnUsd: complete ? usd/7 : null,
      savingPercent: complete && (mode === 'live' || variant === 'A') ? (1-usd/frozen.reference.totals.usd)*100 : null,
      sessionProjection: complete && (mode === 'live' || variant === 'A') ? [5,7,10].map(turns => ({turns, estimatedUsd: usd/7*turns, remainingFrom050ForPlan:.5-usd/7*turns})) : null,
      note: 'B/C/D share the same seven Luna classifier measurements; do not sum their costs as experiment spend. No E2E latency measurement.' };
  });
}
export function scoreReview(review) {
  if (!review.reviewer?.trim() || !review.reviewedAt?.trim()) return { status:'unreviewed', weighted:null };
  const weights = CRITERIA[review.role]; let total=0, used=0;
  for (const [key, weight] of Object.entries(weights)) {
    const value = review.scores[key];
    if (value === null && review.notApplicable?.[key]) continue;
    if (!Number.isInteger(value) || value<0 || value>5) return { status:'unreviewed', weighted:null };
    total += weight*value; used+=weight;
  }
  return { status: review.criticalErrors?.length ? 'critical-failure' : 'reviewed', weighted: used ? total/used : null };
}
export async function blindPack(out, frozen, rows) {
  await fs.mkdir(out);
  const entries = frozen.checkpoints.map(c => ({ checkpoint:c, model:'gpt-6-astra', raw:c.baseline.raw,
    after:c.baseline.after, admission:c.baseline.admission, baseline:true }));
  for (const row of rows) entries.push({ checkpoint:[...frozen.checkpoints,...frozen.supplements].find(c=>c.id===row.checkpointId), ...row });
  const key=[], cards=[];
  for (const e of entries) {
    const id=randomBytes(8).toString('hex');
    key.push({id, checkpointId:e.checkpoint.id, model:e.model, baseline:!!e.baseline});
    const admission=e.checkpoint.role==='classifier' ? e.admission : e.admission && { applied:e.admission.applied, rejected:e.admission.rejected, errors:e.admission.errors };
    const clean=s=>({messages:s.messages,records:s.records,tensions:s.tensions,problems:s.phase2b?.problems.items??[]});
    cards.push({id, checkpointId:e.checkpoint.id, role:e.checkpoint.role, originalMessage:e.checkpoint.message,
      before:clean(e.checkpoint.before), response:e.raw??null, after:e.after?clean(e.after):null, admission:admission??null,
      technicalError:e.call?.error??null, expectations:EXPECTATIONS[e.checkpoint.id],
      manual:{ reviewer:null, reviewedAt:null, role:e.checkpoint.role,
        scores:Object.fromEntries(Object.keys(CRITERIA[e.checkpoint.role]).map(k=>[k,null])), notApplicable:{},
        criticalErrors:[], secondaryErrors:[], evidence:[], notes:null }, auxiliaryLLM:null });
  }
  cards.sort((a,b)=>a.id.localeCompare(b.id));
  await freshJson(path.join(out,'review.json'),{scale:'0 critical/missing; 1 weak; 2 partly useful; 3 correct; 4 very good; 5 exceptional',weights:CRITERIA,cards});
  await freshJson(path.join(out,'private-key.DO-NOT-SHARE.json'),key);
  const lines=['# Ocena anonimowa','Nie otwieraj private-key podczas oceniania. Puste oceny nie oznaczają zera. Źródłem prawdy są wypowiedzi użytkownika, nie odpowiedź referencyjna.','',...cards.flatMap(c=>[
    `## ${c.id} · ${c.checkpointId}`,c.originalMessage.text,'','### Odpowiedź','```json',c.response??'(brak odpowiedzi)','```',
    'Stan przed/po i admission: zobacz kartę o tym samym ID w review.json.',...c.expectations.map(x=>`- ${x}`),'',
    '| Kryterium | Waga | Ocena 0–5 / N/A | Dowód |','|---|---:|---|---|',...Object.entries(CRITERIA[c.role]).map(([k,w])=>`| ${k} | ${w} | | |`),
    '\nOcena człowieka: __; krytyczne błędy: __; drugorzędne: __; uzasadnienie: __.\n'])];
  await fs.writeFile(path.join(out,'review.md'),lines.join('\n'),{flag:'wx'});
}
