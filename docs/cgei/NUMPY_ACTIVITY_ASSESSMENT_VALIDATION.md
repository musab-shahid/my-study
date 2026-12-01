# NumPy activity and assessment validation

**Status:** engineering scientific review completed; subject-matter review remains pending. This report does not certify learner proficiency or instructional efficacy.

## Scope and preserved identifiers

- Lesson: `cgei-ds-lesson-5-2-2`
- Objective: `cgei-ds-o-52-arrays`
- Activity: `cgei-ds-a-52-numpy`
- Formative assessment: `cgei-ds-assess-52-arrays`
- Existing question IDs are retained; the assessment now links `q-52-003`, `q-52-004`, and `q-52-013`. The scale/offset item `q-52-010` remains in the question bank but is not used to represent the seeded-randomness objective.

## Scientific calculation audit

### Shape and time axis

The spatial baseline has shape `(2, 3)`; the time offset has shape `(2, 1, 1)`. Broadcasting produces `temperature.shape == (2, 2, 3)`, interpreted as `(time, latitude, longitude)`. Reducing with `axis=0` therefore computes a temporal mean while preserving the spatial grid.

Before quality masking, the temporal means are:

```text
[[24.5, 25.5, 26.5],
 [25.0, 26.0, 27.0]]
```

The learner must now record the dimension interpretation and why axis 0 is the time axis.

### Broadcasting diagnosis

Adding shapes `(2, 3)` and `(4,)` fails because the trailing dimensions 3 and 4 are unequal and neither is 1. The written diagnosis captures the rule rather than merely recording that Python raised `ValueError`.

### Missingness and denominators

The example marks one observation as NaN and one as the documented toy fill value `-9999`. The mask `isfinite(observations) & (observations != -9999)` excludes both. The fill-value comparison is valid here because the exercise explicitly defines that sentinel; real products require their own metadata/QA specification. Zero rainfall is a valid observation, not a missing value.

After masking, the per-cell valid counts are:

```text
[[2, 1, 2],
 [2, 2, 1]]
```

The corresponding per-cell temporal means are:

```text
[[24.5, 26.0, 26.5],
 [25.0, 26.0, 26.5]]
```

Each cell's mean uses its own valid-observation count as the denominator. The learner now records why both missing-value forms are excluded and how the denominator is interpreted. The fixture contains no all-invalid cell; handling all-NaN slices in production data remains a separate robustness concern.

### Independent rainfall transfer

For the four-month toy dataset:

- Station 1 valid observations are 12 and 4 mm: count 2, mean 8 mm.
- Station 2 valid observations are 0, 18 and 7 mm: count 3, mean (25/3 \approx 8.33) mm.

The zero is valid rainfall. Four synthetic months cannot support a climatological or long-term station inference; the learner is prompted to state this limitation.

### Seeded randomness

The example uses `numpy.random.default_rng(seed=52)` twice and compares the generated arrays. The same seed reproduces the pseudo-random sequence for the same generator/runtime configuration. This is a reproducibility check, not evidence that the simulation is scientifically valid. Reproduction across environments requires recording the code, NumPy/runtime version and generator configuration.

## Objective-to-evidence coverage

| Objective component | Evidence now captured | Interpretation |
|---|---|---|
| Array shape and axis meaning | Shape prediction event + written shape/axis rationale | Learner supplies both a prediction and a scientific explanation |
| Broadcasting | Written diagnosis | Free text is retained, not auto-graded |
| Missing-value handling and NaN-safe summaries | Written mask/denominator rationale + counts/means | Numerical checks provide formative arithmetic feedback only |
| Seeded randomness | Code-execution provenance + written reproducibility rationale + linked `q-52-013` | Does not claim scientific validity |
| Transfer | Independent rainfall counts, means and interpretation/limitation | Different shape and missingness pattern; no proficiency claim |

## Evidence and versioning boundaries

- New practical attempts use activity version 2.
- The evidence log remains append-only. Existing schema/activity version-1 events remain valid; new events use schema version 2 and activity version 2. Replay accepts monotonic schema/activity version upgrades within an attempt and rejects downgrades, without rewriting earlier events.
- Submission stores the seven distinct written responses and references their event IDs, alongside the immutable source snapshot and source hash.
- Free-text responses are not automatically graded. No score, rubric weight, mastery update or progression decision is introduced.
- Practical drafts and evidence remain local to the current device; this change does not add cloud sync.
- Browser Python remains a learning runtime, not a secure sandbox.

## Remaining review before readiness claims

A NumPy/scientific-computing subject-matter reviewer should inspect the wording, distractors, expected response quality and transfer-task suitability. A learning-assessment reviewer should inspect construct representation and any future rubric before automated scoring or progression is considered. The lesson remains draft until those reviews and real-learner validation are completed.
