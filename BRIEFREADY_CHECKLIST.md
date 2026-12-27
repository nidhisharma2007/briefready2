# BriefReady Checklist (IDs 01–19)

Read this file and `BRIEFREADY_RULES.md` at the start of every later part.

Status values: `Not started`, `Verified`, `Implemented but unverified`, `Already working and verified`, `Blocked`.

| ID | Status | Part | Summary / Evidence |
|---|---|---|---|
| 01 | Verified | P0/Reg | Revision authority, active deliverables cleanup, legacy normalization, `If-Match` 409 (`revision_authority.test.js`, `mandatory_regression_af.test.js` Scenario F) |
| 02 | Verified | Reg | Conflict detection for prepaid checkout vs Hindi/Hinglish exclusion; reopened on Undo; opposite resolution removes exclusion (`mandatory_regression_af.test.js` Scenario A) |
| 03 | Verified | Reg | Phase-scoped compatibility and repeated `₹25,000` budgets preserved without combined sum; generalized role normalization for `teachers` vs `parents` etc. (`lib/analysis.js`, Scenario B) |
| 04 | Verified | Reg | Reply splitting into independent pending proposals with no auto-approval (`mandatory_regression_af.test.js` Scenario C) |
| 05 | Verified | Reg | Conflict resolution side preview, active instruction/preview/copy exclusion, and PDF/DOCX sync (`mandatory_regression_af.test.js` Scenarios A, C, D) |
| 06 | Verified | P0/Reg | Final Brief edit sync (`mode: "explicit"`), stale draft detection via `checkBrief`, manual wording survival on reanalysis (`brief_sync.test.js`, Scenario D) |
| 07 | Verified | P0/Reg | Direct question answers reject blank/vague, create pending proposal for exact dates, fix truncated day/year in `PATTERNS.timeline`, block unconfirmed Mark answered (`clarify_validator.test.js`, Scenario E) |
| 08 | Verified | P1/Reg | Independent undo/redo of budget while keeping deadline, `FIELD_CONFLICT` 409 guard, conflict reopening (`reliable_updates_ai_lang.test.js`, Scenario C) |
| 09 | Verified | P1/Reg | Question answer lifecycle history (`pending`, `superseded`, `rejected`, `accepted`, `undone`, `reopened`) (`reliable_updates_ai_lang.test.js`, Scenario E) |
| 10 | Verified | P1/Reg | AI fault classification (`QUOTA`, `TEMPORARY`), bounded retry recovery, secret redaction (`reliable_updates_ai_lang.test.js`, Scenario F) |
| 11 | Verified | P1/Reg | Grammar/article fixes, Hindi framing, rewrite safety lock, stripped superseded comparison amounts in active budget prose (`lib/proposal.js`, `lib/instruction.js`, Scenario C) |
| 12 | Verified | Reg | Context-graph dependency cleanup and zero active conflict edges after resolution (`context_graph_attachments.test.js`, Scenario C) |
| 13 | Verified | Reg | Real PDF & DOCX binary inspection (Devanagari, `₹`, editable `word/document.xml`, embedded Noto subset, `ToUnicode`, `X-Brief-Revision`) (`mandatory_regression_af.test.js` Scenarios D, F) |
| 14 | Verified | Reg | Supported UTF-8/Hindi `.txt`, PDF, DOCX uploads; rejected unsupported/scanned/corrupt files (`context_graph_attachments.test.js`, Scenario F) |
| 15 | Implemented but unverified | P2 | Duplicate UI reduced (`Check brief`, `Full overview`, compact cards, `<details>`); verified via `vm` sandbox tests, not live headless browser click-through |
| 16 | Verified | P2 | Readiness cap, non-conflict pending proposal separation, unsupported confirmation guard, reconciled deductions, next action (`p2_ui_readiness_assistant.test.js`) |
| 17 | Verified | P2 | Read-only Assistant live revision grounding, Hinglish/Hindi/typo intents, assumption surfacing, mutation guards, follow-up context (`p2_ui_readiness_assistant.test.js`, Scenarios C, F) |
| 18 | Implemented but unverified | P2 | Skip link, assertive error alerts, clickable toast Undo/Redo, focus return, Devanagari wrap, mobile CSS/touch targets; verified via CSS/HTML checks only (no headless browser screenshots across 360–1440 px) |
| 19 | Not started | — | Not in scope for this run |

## Baseline & Regression Runs
- Date: 2026-12-26
- Mandatory Regression Suite: `tests/mandatory_regression_af.test.js` (Scenarios A–F + independent variants + real binary PDF/DOCX inspection + two fresh guest HTTP journeys)
- External browser automation: Unavailable in container (no Chromium/Playwright installed); UI markup/CSS/vm tests executed instead.
- Live Gemini API: Not configured in container (`GEMINI_API_KEY` unset); live provider paths remain unverified against real Gemini responses — tests ran in Local Rules mode + injected mock faults.
