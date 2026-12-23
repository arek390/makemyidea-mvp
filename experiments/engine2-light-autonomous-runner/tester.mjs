import fs from 'node:fs/promises';
import { ROOT as PILOT_ROOT, fail } from '../engine2-light-natural-e2e/config.mjs';

// Tester-side routing only. These rules never classify, repair or update model memory.
// Answers are exact excerpts of the approved guide, verified when loading it.
const routes = [
  ['load-path', ['(?:cala|calosc|wylacznie|tylko).*(?:sil|obciaz)', '(?:inn|omin|bocznik).*(?:drog|przenos|obciaz)'],
    'Cała siła jest przenoszona przez powierzchnie trzech czujników, bez innej drogi.'],
  ['fuji-trials', ['fuji.*(?:wynik|prob|powtarzal|skaner)', '(?:prob|wynik|powtarzal|skaner).*fuji', '(?:mik[ai]|grafit|papieru cisnieniowego)'],
    'Wykonano wcześniej próby na mandrelach z podatną uszczelką z miki lub grafitu i papierem Fuji. Wyniki były niejednoznaczne i niepowtarzalne; używano profesjonalnego skanera odczytu ciśnienia.'],
  ['fuji-reading', ['(?:papier|skaner).*(?:kolor|barw|odczyt|ponown|dwa|dwoch)', '(?:kolor|barw|odczyt|ponown).*(?:papier|skaner)'],
    'Papier zmienia kolor trwale pod naciskiem; skaner tylko odczytuje. Nie można użyć tego samego arkusza do dwóch prób obciążenia.'],
  ['new-seal', ['uszczelk.*(?:now|kazd|wymien|ponown)', '(?:now|kazd|wymien|ponown).*uszczelk', '(?:dlaczego|czemu).*(?:trz|3).*czujnik'],
    'W każdej próbie była nowa uszczelka. Brak jednoznacznych wyników Fuji spowodował wybór uproszczonego stanowiska z trzema czujnikami.'],
  ['rotation', ['(?:obroc|obrot|obracan|obrocen).*(?:obejm|clamp)', '(?:obejm|clamp).*(?:obroc|obrot|obracan|obrocen)', '120.*240'],
    'Obroty obejmy 120° i 240° już wykonano: niskie wskazanie nadal występowało najdalej od aktualnej pozycji śruby.'],
  ['diameter', ['srednic.*(?:efekt|zer|wskazan|rozn|wieksz|mniejsz|90|120)', '(?:efekt|zer|wieksz|mniejsz).*srednic'],
    'Przy średnicach mniej więcej powyżej 120 mm efektu zerowania nie było widać, przy około 90 mm występował; użyto tych samych czujników.'],
  ['placement', ['czujnik.*(?:zewnatrz|srodk|rozsun|przesun|mniejsz)', '(?:zewnatrz|srodk|rozsun|przesun|mniejsz).*czujnik'],
    'Czujniki rozsuwano maksymalnie na zewnątrz; nie znaleziono mniejszych na rynku.'],
];
export const POLICY = Object.freeze({ version: 'tester-2', maxTurns: 12, unknownReplies: 2, repeatedReplies: 1,
  maxFactsPerReply: 2, stopOnReady: true, questionMatching: 'explicit lexical routes, not semantic evaluation',
  noExplicitQuestion: 'one unused guide excerpt in fixed queue order',
  factQueue: Object.freeze(['load-path', 'fuji-trials', 'fuji-reading', 'new-seal', 'rotation', 'diameter', 'placement']) });
export const normalize = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ł', 'l').replace(/\s+/g, ' ').trim();
export function questions(reply) {
  // Do not route on explanatory prose or the facilitator's hidden purpose metadata.
  return (reply.match(/[^.!?\n]+[.!?]?/g) ?? []).map(s => s.trim()).filter(s => s.endsWith('?')
    || /^(?:prosze (?:podac|opisac|wyjasnic)|opisz|podaj|wyjasnij)\b/.test(normalize(s)));
}
export async function materials() {
  const guide = await fs.readFile(`${PILOT_ROOT}/TESTER-GUIDE.md`, 'utf8');
  const first = await fs.readFile(`${PILOT_ROOT}/first-message.txt`, 'utf8');
  const facts = routes.map(([id, patterns, text]) => {
    if (!guide.includes(text) || guide.indexOf(text) !== guide.lastIndexOf(text)) throw fail('TESTER_SOURCE_MISMATCH');
    return { id, patterns, text, source: 'TESTER-GUIDE.md', line: guide.slice(0, guide.indexOf(text)).split('\n').length };
  });
  return { first, facts };
}
export function choose(material, previous, reply = '', ready = false) {
  const detected = questions(reply), used = new Set(previous.flatMap(d => d.factIds));
  const remaining = POLICY.factQueue.filter(id => !used.has(id));
  const base = { reply, questions: detected, factIds: [], matches: [], unknown: [], text: null,
    facilitatorObservation: { explicitQuestionDetected: detected.length > 0, detectedQuestionCount: detected.length,
      quality: 'not_scored', note: 'Lexical detection only; ability to continue is a separate tester decision.' } };
  const stop = reason => ({ ...base, action: 'stop', reason });
  if (ready) return stop('MODEL_READY');
  if (previous.length >= POLICY.maxTurns) return stop('TURN_LIMIT');
  if (!previous.length) return { ...base, action: 'send', reason: 'ORIGINAL_FIRST_MESSAGE', text: material.first };
  if (!base.questions.length) {
    // Supply context, not a fabricated answer to an inferred question. Never consult
    // the model's rationale to guess which fact to pick; order is frozen in scopeHash.
    const fact = material.facts.find(f => f.id === remaining[0]);
    const queue = { remainingBefore: remaining, selectedFactId: remaining[0] ?? null,
      remainingAfter: remaining.slice(1), trigger: 'NO_EXPLICIT_QUESTION_DETECTED' };
    if (!remaining.length) return { ...stop('TESTER_FACT_QUEUE_EXHAUSTED'), queue };
    if (!fact) throw fail('TESTER_SOURCE_MISMATCH');
    return { ...base, action: 'send', reason: 'QUEUED_GUIDE_FACT', factIds: [fact.id], text: fact.text,
      queue: { ...queue, position: POLICY.factQueue.indexOf(fact.id) + 1, source: fact.source, line: fact.line },
      deferredFactIds: [], repeatedFactIds: [] };
  }
  if (previous.slice(-POLICY.unknownReplies).length === POLICY.unknownReplies
    && previous.slice(-POLICY.unknownReplies).every(x => x.reason === 'NO_KNOWN_ANSWER')) return stop('TESTER_UNKNOWN_LIMIT');
  const signature = base.questions.map(normalize).join('\n');
  if (previous.filter(x => x.questions.map(normalize).join('\n') === signature).length > POLICY.repeatedReplies)
    return stop('TESTER_REPETITION_LIMIT');
  for (const question of base.questions) {
    const matches = material.facts.flatMap(f => {
      const pattern = f.patterns.find(p => new RegExp(p).test(normalize(question)));
      return pattern ? [{ factId: f.id, question, pattern, source: f.source, line: f.line }] : [];
    });
    if (!matches.length) base.unknown.push(question);
    base.matches.push(...matches);
  }
  base.factIds = [...new Set(base.matches.map(m => m.factId))].slice(0, POLICY.maxFactsPerReply);
  const answers = base.factIds.map(id => material.facts.find(f => f.id === id).text);
  const deferred = [...new Set(base.matches.map(m => m.factId))].filter(id => !base.factIds.includes(id));
  if (base.unknown.length) answers.push('Nie mam dodatkowych danych pozwalających odpowiedzieć na pozostałe pytania.');
  // An unknown is a knowledge limitation, never a newly invented physical measurement.
  return { ...base, action: 'send', reason: base.factIds.length ? 'MATCHED_GUIDE_EXCERPTS' : 'NO_KNOWN_ANSWER',
    deferredFactIds: deferred, repeatedFactIds: base.factIds.filter(id => previous.some(x => x.factIds.includes(id))),
    text: answers.join('\n') };
}
