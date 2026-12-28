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

### Part 1 of 4 — Inspection, Preservation & Shared Architecture (Section A)
- Date: 2026-12-28
- Suite: `node --test tests/*.test.js` — **92 pass, 0 fail, 0 skipped** (includes 6 new tests in `tests/part1_shared_record.test.js`), `compile_applet` pass, `lint_applet` pass, `node --check frontend/static/js/work.js` pass.
- Strengthened:
  - `lib/evidence.js`: Added pure `getRecordDimensions(req, blockedIds)` helper separating evidence, decision, active state, and origin kind; exported `hasExplicitNegation`.
  - `lib/store.js`: Added `getProjectRev(owner, pid)`; updated `normalizeLegacyProject` to flag ambiguous legacy exclusions (`legacy_exclusion_review`, `needs_review`, `review_reason`) without erasing history or status.
  - `lib/workflow.js`: Guarded `projectAnalysisHybrid` against stale late async analysis via `getLatestRev`; deduplicated identical pending proposals in `commitProposals`; enriched stale proposal 409 `CONFLICT` errors with structured comparison `details`; fixed `undoHistoryEntry`/`redoHistoryEntry` to capture `postSideSnapshots` before mutation so conflict-resolution redo restores `side_snapshots`, `created_req`, `deliverable_snapshots`, and removes resolved conflict edges.
  - `server.js`: Wired `getLatestRev` into `projectAnalysisHybrid` and returned 409 `CONFLICT` without saving when skipped as stale.
  - `frontend/static/js/work.js` & `views/workspace.ejs`: Added stale-proposal comparison modal (original baseline vs current committed wording vs proposed update) with reload/reject actions; bumped `work.js?v=20261228-2`.
- Pending external input: `T01`, `T02`, and `T05` referenced from Part 4 have not been provided yet (no Part 4 spec received); they will be reproduced and verified when Part 4 is supplied.
- Still unverified in container: Headless browser click-through / responsive viewport screenshots (IDs 15, 18) and live `GEMINI_API_KEY` responses.

### Part 2 of 4 — Evidence Verification, Client Replies & Conflict Resolution (Sections B, C, D)
- Date: 2026-12-28
- Suite: `node --test tests/*.test.js` — **104 pass, 0 fail, 0 skipped** (includes 12 new tests in `tests/part2_evidence_reply_conflict.test.js`), `compile_applet` pass, `lint_applet` pass, `node --check frontend/static/js/views.js frontend/static/js/work.js` pass.
- Strengthened:
  - `lib/evidence.js`: Added pure `describeEvidenceSupport(req, sources, blockedIds)` separating verbatim quotes, partial/edited divergence, visual-only items, manual confirmations, AI suggestions, and archived/disputed/superseded source flags.
  - `lib/analysis.js`: Stopped merging distinct `technical` requirements under one title; added flexible timeline clause extraction; added `conflict_status`, `newer_side`, `a_approved`, `b_approved` metadata to conflicts; added technology/platform exclusivity conflict detection and quantity/capacity conflict detection (including `objectives` statements like `5 pages` vs `15 pages`).
  - `lib/workflow.js`: Fixed `reconcileConflicts()` so distinct items sharing a generic title and status are never falsely auto-resolved unless descriptions also match; added `does_not_answer` classification for off-topic replies to typed questions (`budget`/`timeline`); added `classifyReplyAgainstRequirement()` (`clearly_answers`, `partially_answers`, `new_requirement`, `changes_requirement`, `contradicts_decision`, `does_not_answer`), `conflict: true` flagging on replies contradicting approved decisions, and `affected_sections` brief impact metadata; stopped `proposals()` from hijacking unrelated linked questions (e.g., new WhatsApp feature pasted into budget question); tracked `conflict_status` (`unresolved`, `awaiting_clarification`, `resolved`) through `executeConflictResolution()` and `reconcileConflicts()`.
  - `frontend/static/js/views.js`, `frontend/static/js/work.js`, `views/workspace.ejs`: Added origin labels (`Client statement`, `Client reply`, `User decision`, `AI suggestion (unconfirmed)`), clickable inline quotes opening highlighted source passages, legacy exclusion review notices, reply classification/conflict/brief-section impact display on proposals, edited-vs-original quote comparison inside source modal, and conflict status/recency/approval indicators in Review and the resolve-conflict modal. Bumped `views.js?v=20261228-1` and `work.js?v=20261228-3`.
- Still unverified in container: Headless browser click-through / responsive viewport screenshots (IDs 15, 18) and live `GEMINI_API_KEY` responses.

### Part 3 of 4 — Complete Workflow, Project Assistant & Generalisation (Sections E, F, H)
- Date: 2026-12-28
- Suite: `node --test tests/*.test.js` — **113 pass, 0 fail, 0 skipped** (includes 9 new tests in `tests/part3_workflow_assistant_generalisation.test.js`), `compile_applet` pass, `lint_applet` pass, `node --check frontend/static/js/views.js frontend/static/js/work.js` pass.
- Strengthened:
  - `lib/analysis.js`: Stopped implying login/customer accounts (`gap_access`) for informational or contact/enquiry websites unless ordering, booking, portal, dashboard, membership, or account features are requested.
  - `lib/workflow.js`: Added impact/dependency-aware question ranking (`rankAndEnrichQuestions` with `rank_score` and `impact_tags`), project-specific `answer_choices` (conflict sides, access options, honest budget/timeline structures without inventing figures), `preservesQuestionMeaning()` + `simplifyQuestionSafely()` preserving numbers, currency, exclusions, alternatives, and conditions, `reopenAllQuestions()` preserving responses/history/approvals, and plain-language `"simpler explanation of the current brief"` intent in `helperDetailed()`.
  - `lib/gemini.js`: Added `validSourceIds` filtering in `validateAnalysisShape()` to strip fabricated source IDs returned by AI; wired active source IDs from `analyseWithGemini()`.
  - `server.js`: Added `test_ok`, `test_code`, and `test_reason` to `POST /api/settings/test-connection`; added `POST /api/projects/:pid/questions/reopen-all`; enforced `preservesQuestionMeaning()` and `simplifyQuestionSafely()` on question `simplify`/`regenerate`.
  - `frontend/static/js/views.js`, `frontend/static/js/work.js`, `views/workspace.ejs`: Fixed Relationships conflict count to report unique active `conflicting` requirements instead of graph edge count (noting link count when different); added `Reopen all` button + confirmation dialog, `impact_tags`, and clickable `answer_choices` chips inside Clarify inline answer editor; added Draft check banner inside Final Brief Preview; added per-file client-side upload validation matching server rules (`attachments` + `max_mb`) without discarding valid files when another fails; surfaced real `test-connection` probe reason in Settings. Bumped `views.js?v=20261228-2` and `work.js?v=20261228-4`.
  - `tests/clarify_validator.test.js`: Updated live HTTP smoke test to assert both (a) off-topic date pasted into `gap_budget` returns `does_not_answer` with no bogus proposal (caught after dev server restart running Part 2 code), and (b) `"20 January 2027"` pasted into `gap_timeline` creates a linked pending proposal.
- Still unverified in container: Headless browser click-through / responsive viewport screenshots across 360–1440 px and Chrome/Safari (IDs 15, 18), visual PDF/DOCX rendering review (binary structure checked only), and live `GEMINI_API_KEY` responses.
