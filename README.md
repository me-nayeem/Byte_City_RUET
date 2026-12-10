# Night Watch

Real-time fraud rule engine for the RUET CSE Fest 2K27 AI Hackathon (Mission 01).
One HTTP service: `GET /health` and `POST /decide`. All state is kept in memory, per `session_id`.

## How it works

```
POST /decide
  raw body ─► JSON parse (MALFORMED_JSON) ─► validation (400s) ─► session / account checks
          ─► sequencer: duplicate? replay stored response · buffered? share its promise
                        given up? 409 STALE_SEQ · same seq, other payload? 409 PAYLOAD_MISMATCH
                        else buffer, drain in seq order, gap timer gives up missing seqs
          ─► pipeline (synchronous): money in ─► frozen ─► funds ─► rules ─► capacity ─► freeze ─► apply
```

| Area | Where |
|---|---|
| HTTP, raw-body parsing, error bodies | `src/http` |
| Field validation (one table per event type) | `src/validation` |
| Ordering, duplicates, gap timeout, stale seqs | `src/session/sequencer.ts` |
| Ledger, holds, hourly capacity, verdicts, freeze | `src/engine/pipeline.ts` |
| Built-in facts and every `f.*` feature (table driven) | `src/facts` |
| Condition evaluator (strict types, missing → false) | `src/rules/evaluator.ts` |
| Rule priority order, decision combination | `src/rules/ruleset.ts` |
| English → rule compiler | `src/rules/compiler` |

### Rule compiler

1. Exact-text cache, warmed with the Night 0 texts.
2. The outcome (decision, reason, freeze, stop) is read from the desk's fixed words with regexes.
3. The condition comes from the LLM (2 parallel calls, a hedged 3rd call, JSON output), checked by a verifier: every number and quoted string in the text must appear in the rule, and every fact must be a legal keyword.
4. **Deterministic fallback parser** (`fallbackParser.ts`): it parses the desk's grammar (both/either/all of these/it is not the case that…) with a phrase-to-keyword lexicon. It is used when the API key is missing or failing, or the call times out, and it also votes when LLM answers disagree.
5. SESSION_START and RULES_UPDATE are ACKed immediately. Money-out events of that session wait until the compile finishes, which has a hard budget of 6.5 s.

## Run

```bash
npm install
cp .env.example .env
npm run dev
npm test
npm run replay -- test/nights/night0.json http://localhost:3000
npx tsx scripts/compile-check.ts test/compiler/corpus2.json
```

Set `OPENAI_API_KEY` in `.env` to enable the LLM path. Without it, the fallback parser compiles every rule.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `OPENAI_API_KEY` | empty | LLM compiler key; empty means fallback parser only |
| `OPENAI_MODEL` | gpt-4.1 | Model name |
| `OPENAI_BASE_URL` | https://api.openai.com/v1 | Any OpenAI-compatible endpoint |
| `COMPILE_BUDGET_MS` | 6500 | Hard limit for compiling one rule |
| `DECISION_POLICY` | most_severe | How several matched rules combine: `most_severe`, `first`, `last` |
| `DEDUPE_REASONS` | true | Remove repeated reason codes |
| `DROP_NONE_WHEN_OTHERS` | true | Drop `NONE` when another reason is present |
| `NIGHTWATCH_NO_LLM` | unset | `1` forces the fallback parser |
| `KEEPALIVE_URL` | auto | Public base URL to self-ping. Detected from `SPACE_HOST` (Hugging Face) or `RENDER_EXTERNAL_URL` (Render) |
| `KEEPALIVE_MS` | 240000 | Self-ping interval |
| `KEEPALIVE` | on | `off` disables self-ping |

## Deploy

State lives in memory, so run **exactly one instance** and do not redeploy during the evaluation window.

### Main host: Render free

`render.yaml` defines one free web service with health check `/health`. The free tier sleeps after 15 minutes without inbound traffic, so the app self-pings `RENDER_EXTERNAL_URL` every 4 minutes. Also add an external pinger.

### Second host: Railway or Koyeb (Dockerfile)

The `Dockerfile` builds a small non-root image. It listens on the platform's `PORT`, or on 7860 if none is set. The keep-alive detects `RAILWAY_PUBLIC_DOMAIN` and `KOYEB_PUBLIC_DOMAIN` automatically, or you can set `KEEPALIVE_URL`.
