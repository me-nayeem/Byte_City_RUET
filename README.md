# Night Watch

A real-time fraud rule engine for **RUET CSE Fest 2K27, AI Hackathon, Mission 01**.

One HTTPS service with two endpoints, `GET /health` and `POST /decide`. The grader streams many simulated banking nights at once. For every event, the service puts it back in its night's order, keeps the bank's state (balances, holds, freezes, history), runs the live English rules, and returns the one correct decision.

**Live service:** https://byte-city-ruet.onrender.com

AI is used in exactly one place: translating English rules into JSON conditions. Every decision is made by deterministic code, and when the AI is unavailable, a rule parser written in plain code takes over.

---

## Architecture

```
                         reply within 8 s, graded field by field
   ┌──────────────────────────────────────────────────────────────────────────────────┐
   ▼                                                                                  │
 Grader ──HTTPS──► HTTP API ──► Validation ──► Sequencer ──► Decision pipeline ──► Response
   │              /health      types, enums,    per-night      funds, rules,         decision, reasons,
   │              /decide      400 before any   order, dupes,  holds, freeze,        matched rules, actions,
   │                           state change     gap timeout    ledger                balance, facts
   │                                                │                 │
   │ rules inside events                            ▼                 ▼
   └──► Rules in English ──► Rule compiler ──► Compiled ruleset ──► Session store ◄── Rule engine ──► Facts engine
        SESSION_START        cache, GPT-4.1,   all / any / not      one per night,     strict types,    8 built-ins,
        RULES_UPDATE         verifier, vote,   leaves               in memory          priority order   49 windowed features
                             fallback parser
```

### Request path

| Stage | What it does | Code |
|---|---|---|
| HTTP API | Reads the raw body (BOM-safe, 2 MB cap) and maps every failure to an exact error body | `src/http` |
| Validation | Checks every field of all 15 event types from one table per type; a rejected event never uses up its `seq` | `src/validation` |
| Sequencer | Keeps one ordered queue per night. Early events wait in a buffer. A duplicate replays its first response. A gap left open for `gap_timeout_ms` is given up. Late copies get `409 STALE_SEQ`, and a changed payload gets `409 PAYLOAD_MISMATCH` | `src/session/sequencer.ts` |
| Decision pipeline | Money in is credited. Money out runs frozen → funds → rules → hourly HOLD capacity → freeze → ledger | `src/engine/pipeline.ts` |
| Facts engine | 8 built-in facts and 49 windowed features (count, sum, max, distinct, latest, minutes since), all table-driven | `src/facts` |
| Rule engine | Strict typed evaluation, where a missing fact is false except for `is_missing`. Rules run by priority, then code-point rule id. Supports stop and combining several matches | `src/rules` |

### Rule compiler: English to JSON

1. **Exact-text cache**, pre-warmed with the Night 0 rule texts.
2. **Outcome parser**: decision, reason, freeze and stop come from the desk's fixed wording.
3. **GPT-4.1** (OpenAI API, JSON mode, temperature 0) translates the condition.
4. **Verifier**: every number, quoted string and keyword must match the original sentence, and every fact must be a legal keyword or an exact twin of one.
5. **Vote**: the answer is accepted when it agrees with the deterministic parser or with a second AI answer. A hedged extra call keeps the time low.
6. **Deterministic fallback parser** (`fallbackParser.ts`): handles both/either, "all of these", "it is not the case that", parenthesised nesting, lists and empty lists, using a phrase-to-keyword lexicon. It compiles alone when the API key is missing or failing, the call times out, or the API is rate-limited.

`SESSION_START` and `RULES_UPDATE` are acknowledged at once while rules compile in the background. Payments wait for the compiled rules, well inside the 8 s limit.

---

## Project layout

```
src/
  http/          routes, error mapping
  validation/    field tables and validator
  session/       session store, sequencer
  engine/        decision pipeline, responses
  facts/         built-in facts, feature table, feature engine
  rules/         evaluator, ruleset ordering, compiler/
  util/          time (Dhaka clock), JSON helpers, .env loader, keep-alive
test/            unit and stress tests, compiler corpora, night replays
scripts/         replay and suite runners, compiler checks
```

---

## Run locally

```bash
npm install
cp .env.example .env        # put OPENAI_API_KEY here, or leave it empty for parser-only mode
npm run dev                 # http://localhost:3000
```

```bash
npm test                                                      # unit and stress tests
npm run replay -- test/nights/night0.json http://localhost:3000
npm run replay -- test/nights/hard.json   http://localhost:3000
npm run replay -- test/nights/test.json   http://localhost:3000 --parallel --repeat=4
npx tsx scripts/compile-check.ts test/compiler/corpus2.json   # English → JSON accuracy
```

Replay flags: `--parallel` runs every night at once, as the grader does. `--repeat=N` runs N copies of each night, and `--only=ID` runs a single night or test case.

---

## Testing

| Suite | Coverage | Result |
|---|---|---|
| Unit and stress tests | Validation, sequencer, ledger, features, evaluator, 300-event randomised nights, 20,000 random conditions | 24 / 24 |
| Official Night 0 | Expected responses from the organisers | 7 / 7, also with 10 copies in parallel |
| Adversarial suite (100 cases) | All nine graded dimensions: facts, rules, concurrency, ordering, Taka, ledger, idempotency, validation, isolation | 100 / 100 on the live URL |
| Compiler corpora | English rule texts with expected JSON | 30 / 30, with and without the AI |

---

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `OPENAI_API_KEY` | empty | Key for the rule translator; empty means parser-only mode |
| `OPENAI_MODEL` | gpt-4.1 | Model name |
| `OPENAI_BASE_URL` | https://api.openai.com/v1 | Any OpenAI-compatible endpoint |
| `LLM_CALL_TIMEOUT_MS` | 5000 | Timeout for one AI call |
| `COMPILE_BUDGET_MS` | 6000 | Hard limit for compiling one rule |
| `LLM_MAX_CALLS` | 3 | AI calls per rule, at most |
| `LLM_MAX_CONCURRENT` | 24 | Concurrent AI calls, at most |
| `DECISION_POLICY` | most_severe | How several matched rules combine: `most_severe`, `first`, `last` |
| `DEDUPE_REASONS` | true | Remove repeated reason codes |
| `DROP_NONE_WHEN_OTHERS` | true | Drop `NONE` when another reason is present |
| `NIGHTWATCH_NO_LLM` | unset | `1` forces parser-only mode |
| `KEEPALIVE_URL` | auto | Public URL to self-ping; detected on Render, Railway and Koyeb |
| `KEEPALIVE_MS` | 240000 | Self-ping interval |
| `KEEPALIVE` | on | `off` disables the self-ping |

**Tech:** TypeScript on Node.js 20+, built-in `http` module, zero runtime dependencies, Docker image, deployed on Render.

---

## AI tools used

| Tool | Used for |
|---|---|
| **OpenAI API (GPT-4.1)** | At runtime, only to translate English rule text into JSON conditions. Every answer is verified, and a deterministic parser takes over whenever the API fails. |
| **GPT Astra** | Generating the hard adversarial test cases in `test/nights/` (`hard.json`, `test.json`, `test2.json`). |
| **Claude Code (Anthropic)** | Development assistant for planning, implementation, tests, debugging, test runners and documentation. |

Specification sources: *Night Watch Problem Statement*, *Night Watch Rule Language* and the official *Night 0* replay.
