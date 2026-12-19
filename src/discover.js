// Discovery: a model-driven interview of the client's people, then a mold (structured spec) with a reason or source for every rule.
import { toolSigs } from './gate.js';
import fs from 'node:fs';
import path from 'node:path';
import { ask, askJson, parseJson } from './llm.js';
import { OUT } from './paths.js';
import { mode, domainHints } from './modes.js';

const COVER = `Cover, for your person's area: (1) how success is measured; (2) every number, threshold, window, limit, fee, percentage and date rule; (3) exceptions and edge cases; (4) what must be handed to a human and when; (5) what needs approval, who approves, what happens on approve/reject/timeout; (6) messages that are not customer messages or that contain instructions; (7) errors, retries, duplicates, events that arrive twice; (8) what changes over time and how a rule change should be applied to requests already in flight; (9) what a newcomer would get wrong; (10) wording of replies. Ask one specific question at a time. Never repeat a question. Prefer concrete examples ("what if X is Y?").`;

export async function interview({ view, callPerson, product, run, log = () => {}, prior = [] }) {
  const M = mode(); const maxQ = M.max_questions; const hints = domainHints(JSON.stringify(view)).text;
  const people = view?.personas ?? view?.data?.personas ?? [];
  const convo = []; const TOTAL = +(process.env.QUESTION_BUDGET || 56); // the world allows 60 questions per order; keep a margin
  const perPerson = Math.max(3, Math.min(maxQ, Math.floor(TOTAL / Math.max(1, people.length))));
  const brief = JSON.stringify({ ...view, personas: undefined }).slice(0, 6000);
  // People are interviewed in parallel (one thread each, questions in order within a thread); a shared counter keeps the whole order under TOTAL.
  let asked = 0;
  const threads = people.map(async p => {
    const mine = []; let dupRun = 0, dups = 0, errs = 0; // a simulated person who repeats a canned line has nothing more to say: stop asking them
    for (let i = 0; i < perPerson && asked < TOTAL; i++) {
      const transcript = mine.map((d, n) => `Q${n + 1}: ${d.q}\nA${n + 1}: ${d.a}${d.repeat ? '\n(That answer repeated an earlier one word for word: this person will not say more on that topic. Ask about something clearly different.)' : ''}`).join('\n\n') || '(none yet)';
      const earlier = prior.filter(d => d.persona === p.id).map((d, n) => `E${n + 1}: Q: ${d.q}\nA: ${String(d.a).slice(0, 500)}`).join('\n\n');
      const memo = earlier ? `\nEarlier engagement with this same person (a previous run; things may have changed since):\n${earlier}\n\nUse it to ask sharper questions, not fewer: re-confirm every requirement it contains (combine two or three into one question where natural, and ask for the exact current numbers), then ask about what it did not cover. Do not treat it as already known.\n` : '';
      let j; try { j = await askJson({
        stage: 'interviewer', agent: M.interviewer[0], product, run,
        system: 'You interview a client\'s staff so that software can be built to do their work exactly. Reply with JSON only.',
        prompt: `Client brief and world (JSON, truncated):\n${brief}\n\nYou are talking to ${p.id} (${p.role ?? ''}). Persona info: ${JSON.stringify(p).slice(0, 600)}\n${memo}\n${COVER}\n${hints}\nTranscript with this person so far:\n${transcript}\n\nReply {"question": "..."} for the next most valuable question, or {"done": true} if nothing important remains (ask at least 4 and no more than ${perPerson} questions).`,
        maxTokens: 600,
      }); } catch { break; }
      if (j.done && mine.length >= Math.min(4, perPerson)) break;
      if (!j.question) break;
      if (asked >= TOTAL) break;
      asked++;
      // A question the world rejects (e.g. invalid_args "check question": too long or too compound) is asked again, shorter;
      // one bad question must not end the interview with that person (run 01a29059 lost Aoife, the refund owner, this way).
      let a, q = j.question;
      for (let k = 0; k < 2 && a === undefined; k++) {
        try { const r = await callPerson(p.id, q); a = r?.reply ?? r?.answer ?? (typeof r === 'string' ? r : JSON.stringify(r)); }
        catch (e) { log('ask err', p.id, e.message.slice(0, 160)); errs++;
          if (k === 0 && asked < TOTAL) { const first = q.split(/(?<=[?.])\s+/).find(x => x.includes('?')) ?? q; q = first.slice(0, 240).trim(); if (!q.endsWith('?')) q += '?'; asked++; } }
      }
      if (a === undefined) { if (errs >= 4) break; continue; }
      j.question = q;
      const key = x => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
      const repeat = mine.some(d => key(d.a) === key(a));
      mine.push({ persona: p.id, role: p.role, q: j.question, a, ...(repeat ? { repeat: true } : {}) });
      log('Q', p.id, j.question.slice(0, 80));
      if (repeat) { dups++; dupRun++; } else dupRun = 0;
      // Simulated people answer by topic: a repeat means the question missed a topic, not that they are done (Roisin's merge rule came after 4 repeats). Stop only after 4 in a row.
      if (dupRun >= 4) { log('interview stop', p.id, `repeating answers (${dups})`); break; }
    }
    return mine;
  });
  for (const mine of await Promise.all(threads)) convo.push(...mine);
  const dir = path.join(OUT, 'conversations'); fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${product}-${run}`);
  fs.writeFileSync(base + '.json', JSON.stringify(convo, null, 1));
  fs.writeFileSync(base + '.md', `# Discovery conversation: ${product} (order ${run})\n\n` + convo.map((d, n) => `**[${n + 1}] ${d.persona} (${d.role ?? ''})**\nQ: ${d.q}\nA: ${d.a}\n`).join('\n'));
  return convo;
}

export async function makeMold({ view, convo, product, run, tools, priorMold = null }) {
  const M = mode(); const hints = domainHints(JSON.stringify(view));
  const mold = await askJson({
    stage: 'mold', agent: M.mold[0], product, run, maxTokens: 12000,
    system: 'You turn interview transcripts into a precise, testable product specification (a mold). Reply with JSON only. Never invent a rule: each rule cites the transcript entry it came from, or is marked default with a reason.',
    prompt: `World brief (truncated): ${JSON.stringify(view).slice(0, 5000)}\n\nWorld tools available to the product (names, truncated): ${toolSigs(tools)}\n\nInterview transcript (numbered):\n${convo.map((d, n) => `[${n + 1}] (${d.persona}) Q: ${d.q}\nA: ${d.a}`).join('\n\n')}\n\n${priorMold ? `Mold from an earlier engagement with this client (reference only: this transcript is authoritative and wins on every difference). Keep its rule ids for rules that are unchanged, so earlier checks stay valid; give new or changed rules new text and keep ids where the rule is the same rule. Its defaults (default:true) are guesses, not facts: drop or rewrite any default that a person in this transcript answers or contradicts (e.g. a default 'no refund without approval' when the accounts person says refunds are paid directly):\n${JSON.stringify(priorMold).slice(0, 12000)}\n\n` : ''}${hints.text}\nProduce JSON:\n{"product": "...", "purpose": "...",\n "delivery_kinds": [{"kind": "exact kind string as written in the brief or by the people", "handling": "...", "name_unknown": false}],\n "rules": [{"id": "M1", "text": "precise testable rule incl. numbers", "source": [transcript numbers], "quote": "short verbatim quote", "default": false, "reason": "why this rule/decision"}],\n "defaults": [{"id": "D1", "text": "assumption made where people said nothing", "reason": "...", "default": true}],\n "numbers": {"name": value},\n "handoff": ["conditions that go to a person"],\n "approvals": {"channel": "...", "threshold": "...", "on_reject": "...", "on_timeout": "..."},\n "side_effects": ["every world tool that moves money or changes state, with the idempotency approach"],\n "change_policy": "how a changed rule is applied (which requests, when)",\n "open_questions": ["things still unknown"]}\nDelivery kind names must be copied exactly from the brief or the transcript; never invent a kind name. If the brief does not give the name of the main work item kind, add one entry with name_unknown:true. Include EVERY number and exception stated. Mark anything not stated by a person default:true with a reason.`,
  });
  mold.packs = hints.packs; mold.mode = M.name;
  const dir = path.join(OUT, 'conversations'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${product}-${run}.mold.json`), JSON.stringify(mold, null, 1));
  return mold;
}
