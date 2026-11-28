# Project memory

## Product intent & audience

- Educational learning/quiz application with structured curriculum (units → lessons → topics).
- Features a quiz engine, diagnostic placement mode, and unit/content validation gates.
- Likely serves self-directed learners or students studying a structured curriculum (CGEI framework).

## Brand personality & voice

- Technical, concise, status-oriented reporting style (green checks, counts, phase summaries).

## Visual design & UX direction

- Stack: Vite + React, Tailwind CSS, Lucide React icons, `@/` path alias for `src/`.
- Design intent: production-worthy, polished, non-generic UI (per `.bolt/prompt`).
- No extra UI/icon/theme packages beyond defaults.

## Decisions, constraints & rationale

- **Roadmap phases tracked**: Phase 3 (diagnostic placement) and Phase 4 (CGEI unit validation) are complete.
- **Placement Check mode**: ~15 questions spread breadth-first across topics; reuses existing quiz engine; recommends weakest topic instead of defaulting to first unstudied.
- **Unit validation gate (validated)**: requires real content, objectives, worked examples, specific source citations, ≥3 questions/lesson, ≥2 cognitive levels. Unit 8.2 passes this.
- **Review-readiness gate**: higher bar — full traceability mapping + reviewer-signed readiness evidence; correctly still blocked for 8.2.
- **Test suite**: ~632 tests (631 pass, 1 skipped, 0 fail); typecheck and build clean.
- **Deferred items**:
  1. Surface `probAboveThreshold` and skill-level models more broadly in UI.
  2. Assistance/hint tracking — no fields exist yet on attempt records.

## Open questions & assumptions

- What CGEI stands for / full scope of curriculum is assumed but unconfirmed.
- Next direction undecided: resume deferred item, start new phase, or other.
- How hint/assistance tracking should be modeled on attempts (field design, UI surfacing) is unresolved.
- Traceability mapping requirements for review-readiness gate are not yet detailed.