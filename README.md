# BriefReady

**The Adaptive Requirement Compiler — _Crazy about clarity._**

Turn scattered client chats, rough notes, and uploaded documents into clean, structured, editable project briefs—with every requirement linked back to its exact source evidence, open decisions kept visible, and no unapproved silent changes.

**Live Website:** [https://briefready-theadaptivecompiler.ai.studio/](https://briefready-theadaptivecompiler.ai.studio/)

---

## Table of Contents

- [Why BriefReady](#why-briefready)
- [Key Capabilities](#key-capabilities)
- [Workspace Walkthrough (5 Tabs)](#workspace-walkthrough-5-tabs)
- [AI Engine & Deterministic Safeguards](#ai-engine--deterministic-safeguards)
- [Technology Stack](#technology-stack)
- [Running Locally](#running-locally)
- [Environment Variables](#environment-variables)
- [Testing & Scripts](#testing--scripts)
- [Project Structure](#project-structure)
- [Security, Privacy & Current Limitations](#security-privacy--current-limitations)
- [Future Scope](#future-scope)

---

## Why BriefReady

Vague client requests (*"Build a modern website quickly"*) lead to assumed scope, missed expectations, and avoidable rework. BriefReady sits **before estimation, contracts, and development**, separating what is clearly stated from what still needs confirmation:

- **Confirmed** — Explicitly stated in the request with verified quote evidence (or explicitly confirmed by the user).
- **Unclear** — Mentioned vaguely (e.g., *"modern"*, *"ASAP"*, missing implementation detail) and needs definition.
- **Missing** — Important project decisions not supplied yet (e.g., audience, budget, timeline, acceptance criteria).
- **Assumptions, Exclusions, Conflicts & Rejected** — Kept explicitly separated so risks and trade-offs never vanish into confirmed scope.

No account is required to get started—visitors can launch a project immediately or explore the interactive **Luna Studio** sample preview directly from the landing page.

---

## Key Capabilities

- **Source Tracing & Evidence Verification** — Tags each requirement by origin (*Client statement*, *Client reply*, *User decision*, or *AI suggestion*) and classifies evidence strength (*exact*, *normalized/contextual*, *partial/ambiguous*, *insufficient*, or *manual confirmation*) with page, paragraph, line, and character offsets. Clicking a quote highlights the exact matching occurrence in the original source.
- **Noise-Tolerant Multilingual Understanding** — Works across **English, Hindi (Devanagari), and Hinglish**. Normalises punctuation, line breaks, curly quotes/dashes, non-breaking spaces, zero-width characters, BOMs, Devanagari digits (`०–९`), and Devanagari danda (`।`/`॥`) while preserving original highlight offsets. Understands mixed currency formats (`₹35,000`, `35k`, `35 hazaar`, lakh, crore) and relative increases vs. updated totals.
- **Negation, Qualifier & Deferral Guards** — Recognises exclusions (`nahi chahiye`, `mat lagana`), optional cues (`zaroori nahi`), and exclusive constraints (`sirf`). Prevents false confirmations from deferrals (*"will confirm later"*), dates, budgets, order IDs, or non-answers, and splits multi-clause replies so confirmed parts settle while deferred parts stay pending.
- **Conflict Detection & Guided Resolution** — Flags contradictions across scope, budget, timeline, functional/technical choices (including guest checkout vs. mandatory login, even when a guest clause mentions negated login), and dependencies. Never picks a winner automatically; displays both statements side by side with sources, explanation, impact preview, and five resolution choices (**Keep A**, **Keep B**, **Apply to different phases or roles**, **Enter custom resolution**, or **Ask client**).
- **Human-in-the-Loop Client Replies** — Every proposed update from a pasted or inline reply shows a **Before / After** comparison, classification, reason, source snippet, and affected items. Nothing changes the brief until you click **Accept**, **Edit & accept**, **Reject**, or **Keep pending**.
- **Adaptive Professional Perspectives** — Automatically selects **up to six** domain-relevant professional roles from `lib/roles.json` (e.g., *Frontend Developer*, *Backend Developer*, *UI/UX Designer*, *QA Engineer*, *Security Specialist*, *Project Lead*, *Domain Specialist*) with tailored findings linked to requirements.
- **Change History with Undo / Redo** — Records edits, approvals, and conflict resolutions with one-click **Undo** and **Redo** while preserving history. Revision checks (`If-Match`) prevent silently overwriting newer edits.
- **Read-Only Project Assistant** — Answers questions grounded strictly in the active project's facts, quotes, conflicts, dependencies, history, and brief, with clickable evidence chips. Never modifies approved state or invents missing details; routes change requests safely to **Client clarification**.
- **Styled PDF & DOCX Exports** — Generates print-ready **PDF** (with embedded `Noto Sans Devanagari` for Hindi/Devanagari and `₹`) and **Word (`.docx`)** files—with optional **Notes & sources** editions, clear Draft/pending markers, and the `X-Brief-Revision` header.
- **Responsive & Accessible** — Includes skip links, ARIA roles/live regions, visible focus rings, keyboard shortcuts (`Ctrl/Cmd + Enter`, `Escape`), collapsible mobile drawer navigation, safe-area insets, `prefers-reduced-motion` support, and layouts down to `350px`.

### Landing Page Highlights
- Animated hero checklist artwork (WebM video with animated WebP and static PNG fallbacks).
- Interactive 5-tab **Luna Studio** sample preview with auto-tour and keyboard arrow navigation.
- Clickable 5-stage workflow overview, capability cards, shared workspace tool cards, **14 project-type quick launchers**, **Demo Mode**, and an FAQ accordion.

---

## Workspace Walkthrough (5 Tabs)

Across all tabs, the **Shared Workspace Shell** provides:
- **Left Sidebar** — Create, search, rename, and open projects; switch tabs; open **Settings** (engine/model info, live connection test, speech status, separate demo).
- **Top Header** — Project rename/delete, live save and sync status (*Saved*, *Saving…*, *Draft saved*, *All sections synchronized*, *Retry save*), **Change History** (Undo/Redo), and **Project Assistant**.
- **Right Insights Panel** — **Brief Readiness Score** (0–100% with blocker warnings, next-best-step link, and clickable breakdown), **Perspectives**, **What you have told us** memory links, and session privacy note.

### 1. Request
- Collects client messages in **English, Hindi, or Hinglish** (up to `20,000` characters per message; `Ctrl/Cmd + Enter` to submit).
- Accepts **`.txt`, `.md`, `.pdf`, and `.docx`** attachments (up to `15 MB` per file by default, up to `16` attachments per project including archived sources).
- Displays live contextual hints (target audience, timeline, budget, success criteria) and **Details worth adding** suggestions (*Answer*, *Add to conversation*, or *Dismiss*).
- **Add message** saves context without re-running analysis; **Analyse Project** extracts requirements, relationships, conflicts, and clarification questions.

### 2. Review
- Filterable tabs with live counts: **Confirmed**, **Unclear**, **Missing**, **Assumptions**, **Exclusions**, **Conflicts**, and **Rejected** (when present).
- Each card shows status, area, origin label, phase/role tags, verification state, clickable source quote, and expandable **Evidence & details**.
- Supports **Impact preview**, requirement editing (re-checking support while keeping original wording), **Confirm / Keep / Reject** for assumptions, and **Resolve conflict** workflows.

### 3. Relationships
- Interactive **Cytoscape.js** node-and-edge graph plus a mobile-friendly **List** view toggle.
- Distinguishes requirements (rounded rectangles) from deliverables (cut-corner boxes), colour-coded by status, with solid (verified), dashed (inferred), and thick orange (conflict) links.
- Includes node search, relationship filters (`dependency`, `impact`, `shared`, `conflict`, `delivery`), layouts (*Auto*, *Flow top-down*, *Cluster*, *Grid*), zoom/pinch/pan, fit viewport, single-node concentric focus, fullscreen mode, and clickable node/link inspection modals.

### 4. Clarify
- Lists prioritised questions (`high`, `medium`, `low`) with state tracking (*Open*, *Partially answered*, *Answered with evidence*, *Manually closed*).
- Supports both **Paste Client Reply** (multi-question splitting + ambiguity picker when several questions match) and **Inline Answer Question** (suggested choice chips, draft preservation on errors, honest pending/partial handling).
- Includes proposal review cards (**Accept**, **Edit & accept**, **Reject**, **Keep pending**), **Copy all**, **Reopen all**, **Simplify**, **Edit**, **Copy**, **Regenerate**, **Mark answered / Reopen**, **Remove**, plus expandable **Answer history** and **Original replies** archives.

### 5. Final Brief
Three focused sub-views:
1. **Proposal** — Editable brief sections including the single copy-paste **Final Project Instruction** paragraph, autosave with optimistic `If-Match` conflict reconciliation (*Keep mine*, *Use updated*, *Merge*), **Compare**, **Regenerate**, optional fact-checked AI **Rewrite**, **Check brief**, **Preview**, **Copy brief**, and **PDF / DOCX** export (with draft/unsynchronised warnings).
2. **Notes & sources** — Keeps assumptions, open decisions, missing items, questions, and source references separate from agreed commitments, with **Check brief**, **Copy notes**, and **PDF with notes / DOCX with notes** exports.
3. **Checklist** — Deliverables grouped into **Confirmed**, **Blocked by conflict**, **Proposed**, and **Pending clarification / review**, with persistent completion ticks, add/edit/remove modals, **Copy checklist**, and an archive for superseded items.

---

## AI Engine & Deterministic Safeguards

BriefReady pairs **Live Gemini AI** with a full **built-in Local rules engine** wrapped in deterministic verification:

- **Live AI (`lib/gemini.js`)** — Uses `@google/genai` via `ai.interactions.create` with structured JSON schemas, configurable thinking level, strict source-ID validation, hard timeout protection, bounded wall-clock retries (skipping timeouts and quota errors), and disk-persisted cooldown (`gemini-cooldown.json`).
- **Evidence & Rewrite Verification** — Non-missing claims are checked against original source text (`lib/evidence.js`); unsupported claims cannot be silently marked *Confirmed*. Brief rewrites are blocked if they alter numbers, currencies, dates, negations, or roles.
- **Automatic Local Rules Fallback** — When `GEMINI_API_KEY` is not set, in Demo Mode, or during quota (`429`), timeout, authentication, overload (`503`), or malformed-response issues, BriefReady runs seamlessly on its deterministic Local rules engine (`lib/analysis.js`, `lib/workflow.js`, `lib/evidence.js`, `lib/instruction.js`, `lib/proposal.js`, `lib/roles.json`).
- **Live Status Check** — **Settings → Test connection** shows the active engine, model status, and live connectivity check.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Runtime & Server** | Node.js `>=20` (ES Modules), Express `^5.3.0`, EJS `^7.0.2`, `dotenv` `^18.0.10` |
| **Frontend UI** | Vanilla ES2020+ JavaScript (no frontend framework or bundler), custom CSS3, Bootstrap CSS (`bootstrap.min.css`), Lucide Icons (`lucide.min.js`), self-hosted Inter & Manrope variable fonts |
| **Relationship Graph** | Cytoscape.js (`cytoscape.min.js`) with `grid`, `breadthfirst`, `concentric`, and `cose` layouts |
| **AI & Local NLP Engine** | Google GenAI SDK (`@google/genai` `^3.12.0`), plus deterministic multilingual rule/regex engine |
| **File Uploads & Parsing** | Multer `^2.5.0` (memory storage, default `15 MB`) + custom pure-Node extractors for `.txt`, `.md`, `.pdf` (`FlateDecode` via `zlib`), and `.docx` (OOXML ZIP via `zlib` with zip-bomb caps) |
| **Document Export** | PDFKit `^0.21.0` with embedded `NotoSansDevanagari.ttf` (SIL OFL) for Devanagari & `₹`, plus `docx` `^9.19.0` |
| **Session & Persistence** | Atomic disk-persisted JSON store (`lib/store.js`, `DATA_DIR` default `.data/`, optional `memory`), `cookie-parser` `^1.4.7`, CSRF tokens (`X-CSRF-Token`), optimistic `If-Match` revision control, `X-Brief-Revision` export headers, secret redaction |
| **Testing** | Node.js built-in test runner (`node --test tests/*.test.js` — 145 passing tests) and `node --check` syntax checks |

---

## Running Locally

### Prerequisites
- **Node.js 20 or newer** (check with `node -v`)
- **npm** (included with Node.js)

### Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/nidhisharma2007/briefready2.git
cd briefready2

# 2. Install dependencies
npm install

# 3. Create your local environment file (optional)
cp .env.example .env
# Add GEMINI_API_KEY=... inside .env to enable Live Gemini AI.
# Leave it blank to run in built-in Local rules mode.

# 4. Start the server
npm start
```

Open **`http://127.0.0.1:3000/`** in your browser.  
The health endpoint is available at **`http://127.0.0.1:3000/health`**.

---

## Environment Variables

All environment variables are optional and defined in `.env.example` (never commit real API keys):

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(empty)* | Server-side Gemini API key (`PRIMARY_API_KEY` also supported). Leave blank to run in **Local rules** mode. |
| `GEMINI_MODEL` | *(default alias)* | Optional Gemini model override (`PRIMARY_MODEL` also supported). |
| `PORT` | `3000` | HTTP port the Express server listens on. |
| `DATA_DIR` | `.data/` | Directory for atomic JSON persistence of sessions, projects, and cooldown state. Set to `memory` for ephemeral in-memory mode. |
| `MAX_UPLOAD_MB` | `15` | Maximum upload size in MB for `.txt`, `.md`, `.pdf`, and `.docx` files (clamped between `1` and `25`). |
| `AI_TIMEOUT_SECONDS` | `6` | Timeout per live AI request before falling back cleanly to Local rules. |
| `DEMO_MODE` | `false` | Set to `true` to open new guest sessions on the **Luna Studio** sample project. |

---

## Testing & Scripts

```bash
# Start the production/local server
npm start

# Start in development mode
npm run dev

# Syntax-check core server & lib modules
npm run build
npm run lint

# Run the full automated test suite (145 passing tests)
npm test
```

You can also run the test command directly:

```bash
node --test tests/*.test.js
```

---

## Project Structure

```text
server.js              Express 5 server, security headers, sessions/CSRF, SSR pages & /api/* routes
lib/
  analysis.js          Local rules engine, multilingual extraction, conflict detection, perspectives & readiness
  attachments.js       Pure-Node extractors for .txt, .md, text-based .pdf, and .docx (with safety caps)
  evidence.js          Unicode-aware quote matching, offset mapping, repeated-phrase & negation verification
  export.js            Styled PDF (PDFKit + Noto Sans Devanagari) and DOCX generation
  fonts/               Embedded NotoSansDevanagari.ttf and license (OFL.txt)
  gemini.js            @google/genai integration, schemas, timeouts, bounded retry & cooldown fallback
  instruction.js       Final Project Instruction synthesis
  proposal.js          Editable brief sections, reconciliation & numeric/term preservation checks
  roles.json           Domain-to-professional-role mapping for Adaptive Perspectives
  store.js             Atomic disk-persisted JSON store (with DATA_DIR=memory support) & revision checks
  workflow.js          Requirements, history/undo/redo, clarifications, decision checks, deliverables & assistant
views/                 EJS templates (landing, workspace, error, partials)
frontend/static/
  css/                 base.css, landing.css, work.css
  js/                  base.js, landing.js, noir-motion.js, views.js, work.js
  images/              Landing page artwork (PNG, WebP, WebM) and brand mark (SVG)
  vendor/              Vendored Bootstrap, Cytoscape, Lucide, Inter & Manrope fonts, and LICENSES.txt
tests/                 Unit, multilingual, conflict, reply, regression & live HTTP integration tests
```

---

## Security, Privacy & Current Limitations

- **Session-Scoped Storage:** Guest sessions use a 30-day cookie (`briefready_sid`) backed by atomic JSON files under `DATA_DIR` (default `.data/`). Export a **PDF** or **DOCX** copy before clearing browser cookies or resetting storage.
- **Server-Side Keys Only:** API keys stay strictly in `process.env`, are never sent to the browser, and AI outputs pass through secret redaction before display.
- **CSRF & Concurrency Guards:** State-changing API routes enforce `X-CSRF-Token` validation and `If-Match` revision checks, returning `409` instead of overwriting newer changes.
- **File Limits:** Text-based `.txt`, `.md`, `.pdf`, and `.docx` uploads are supported. Scanned/image-only or encrypted PDFs are flagged with a clear message—paste the text directly instead.
- **Human Review Still Matters:** Source quotes prove what was written, and conflict checks are heuristic; final interpretation and scope approval always stay with the user.
- **Live AI Notice:** When `GEMINI_API_KEY` is configured, analysis sends request text and extracted attachment text to Gemini; review its terms before uploading confidential client data.

---

## Future Scope

1. **AI-Based Cost Estimation** – Estimate project costs based on requirements, complexity and resources.
2. **Intelligent Timeline Prediction** – Generate realistic project timelines and development milestones.
3. **Scope Creep Detection** – Identify additional client requests beyond the approved project scope and estimate their impact.
4. **Client Approval Portal** – Allow clients to review, clarify and approve requirements through a secure shared link.
5. **WhatsApp and Email Integration** – Automatically extract requirements from authorised client conversations.
6. **Real-Time Team Collaboration** – Enable multiple team members to review, comment and update requirements collaboratively.
7. **Automatic Task Generation** – Convert approved requirements into development tasks, user stories and subtasks.
8. **Project Management Integration** – Connect BriefReady with Jira, Trello, GitHub, ClickUp and Notion.
9. **Requirement-to-Delivery Verification** – Compare completed projects against approved requirements to identify missing functionalities.
10. **AI-Powered Knowledge Base** – Use authorised historical project data to improve suggestions, estimations and requirement analysis.
11. **Automated Client Follow-ups** – Generate reminders for unanswered questions, pending approvals and missing information.
12. **Custom Branding and White-Labelling** – Allow agencies to generate documents and client portals under their own brand identity.
13. **Enterprise Security and Access Control** – Introduce role-based permissions, advanced privacy controls and secure organisational workspaces.
14. **Commercial SaaS Platform** – Introduce subscription-based plans for freelancers, agencies, startups and enterprises.
