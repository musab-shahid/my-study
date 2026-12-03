# Practical evidence: interpretation, limits, and validation contract

**Reviewed:** 2026-12-03  
**Status:** research prototype; descriptive evidence only. Not a validated measure of competence, mastery, retention, or transfer.

## Purpose and governing principle

My Study's practical-learning work should support the claim that a learner can independently apply a defined skill, retain it over time, and transfer it to an unfamiliar problem. The present implementation records useful process evidence, but it does not yet justify those broad claims.

The governing rule is: **never let an evidence label imply a stronger learner claim than the task, scoring rule, and validation evidence support.**

This follows the *Standards for Educational and Psychological Testing* (AERA, APA, & NCME, 2014): validity concerns the evidence and theory supporting a particular interpretation and use of assessment results. It is not a blanket property that can be assigned to an assessment. The standards also call for clear intended interpretations and uses, and evidence appropriate to those interpretations. Evidence-Centered Design (ECD) makes the design argument explicit through a learner/proficiency model, an evidence model, and a task model.

These frameworks are design references, not a claim that My Study or this pilot has been formally validated or certified against them.

## What the implementation records today

### Practical activity evidence

The append-only practical evidence contract records activity provenance, attempt/session identifiers, ordered events, prediction checkpoints, hint reveals, code execution outcomes, typed responses, and immutable submission snapshots. Code execution records source hashes, runtime version, outcome, and duration. Local persistence is device-local; it is not account-wide or cross-device evidence continuity.

The NumPy source activity includes a shape prediction, a progressive hint sequence, editable Python executed by Pyodide, execution output/errors, and written responses. Its submission requires a successful run of the current source plus completed responses. That establishes that a submission was saved with a successful execution and associated responses. It does **not** establish that the submitted method is scientifically correct or that every written response is correct.

The transfer activity is mounted in the lesson and uses a different three-station rainfall array and missing-value pattern. It requires a successful current run, checked valid-day counts and station means, and a written interpretation. The calculation check compares entered values with expected values; it does not inspect the Python program to establish that the learner used a valid method. The transfer activity does not currently reproduce the source activity's prediction-before-execution and progressive-hint sequence.

### Practical competence signal

`buildPracticalCompetenceSignal` summarizes one replay-validated attempt. It reports execution outcomes, hints, responses, predictions, and a heuristic assistance label. The current assistance thresholds are:

| Label | Current heuristic |
| --- | --- |
| none | 0 hints and at most 2 code runs |
| minimal | at most 1 hint and at most 4 code runs |
| moderate | at most 2 hints and at most 8 code runs |
| heavy | otherwise |

A submission is marked `independentLeaning` when it exists, at least one code run succeeded, and the heuristic label is none or minimal.

These thresholds are **unvalidated design heuristics**. Run count is not a reliable measure of help-seeking or independence: careful debugging can require many runs, while copied or ineffective code can execute successfully. The signal does not inspect method correctness. Therefore `independentLeaning` must remain a descriptive process label; it must not be presented as demonstrated independent competence, a proficiency level, a mastery update, or a high-stakes decision variable.

### Delayed practical observations

`computePracticalDelayedRetention` counts independent-leaning submissions that occur at least the configured number of days after another attempt on the same activity. This is a timestamp-based descriptive observation. It does not schedule a delayed retrieval opportunity, ensure a new prompt, verify task correctness, or record a controlled retrieval condition. A time gap between attempts is not, by itself, evidence that a spaced-retrieval intervention occurred or that learning was retained.

The helper must not be interpreted as a retention rate or forgetting curve. A defensible retention measure needs a defined target construct, eligible learner/attempt denominator, task-equivalent or calibrated prompts, task-specific scoring, specified delay windows, and missing-data rules.

### Transfer observations

`CgeiNumpyTransferLab` is a real second task, not merely a stub. It changes the rainfall data and missingness pattern and records its own evidence. However, it is still a narrow pilot. Numerical answer checks do not validate the submitted method, and a written interpretation is not yet scored against a reviewed rubric.

The transfer-observation calculation is being corrected to use an explicit attempt-level unit: **one qualifying transfer attempt × one unique configured source/transfer activity pair**. Repeated configuration rows are deduplicated. Each transfer attempt is linked to the latest qualifying source submission that occurred strictly earlier and meets the configured minimum delay (the delay boundary is inclusive); equal-time source attempts use a deterministic attempt-ID tie-break. This avoids the previous Cartesian over-counting of every eligible source attempt against every transfer attempt.

The helper reports the number of attempt-pair observations separately from the number of unique transfer attempt IDs; one transfer attempt that qualifies under two distinct configured pairs contributes two observations but only one transfer-attempt count. Neither count is an independent learner. The evidence envelope does not currently provide a validated learner-level sampling frame, so these counts must not be reported as learner-level rates, independent sample sizes, or population estimates. The calculation remains descriptive and inherits the limitations of the underlying unvalidated assistance heuristic and lack of method-level correctness scoring.

### Learner summary and recommendations

`summarizeLearnerEvidence` keeps quiz readiness and practical evidence in separate fields; it does not average them into one score. `recommendFromPracticalSignals` produces descriptive suggestions only. Neither helper establishes a validated adaptive model or controls mastery, readiness, due dates, or the production scheduler.

The structural NumPy assessment checklist is not an assessment validation study. Its human-review-required item deliberately remains unresolved.

The `LearnerEvidenceDebugPanel` is currently rendered on the ordinary Progress screen. It is therefore **not author-only or access-controlled**, despite its “private” label. Until a proper author/developer access boundary exists, product copy and documentation must not describe it as private. Its technical summary should not be mistaken for learner-facing feedback or a validated recommendation.

## Evidence-centered design contract for future claims

Before a practical signal can support a stronger learner claim, define the following chain for each objective.

| ECD element | Required specification |
| --- | --- |
| Learner/proficiency claim | A narrowly stated skill and population, e.g. independently applying array masking and aggregation to environmental observations |
| Task model | The data, prompt, allowed tools, time/assistance conditions, novelty, and expected reasoning are specified |
| Evidence model | Observable code/method features, numerical results, explanations, and error patterns that support or contradict the claim are specified |
| Scoring/rubric | Correct methods and outcomes, acceptable alternatives, partial credit, misconceptions, and decision rules are reviewed before use |
| Interpretation/use | The exact claim the evidence permits, who may see it, and what decisions it may and may not influence are stated |

For the NumPy rainfall objective, a task-valid rubric should distinguish at least:
- Correctly excluding both NaN and the documented fill value without excluding valid zero rainfall.
- Computing valid counts using the correct axis and denominator.
- Computing station means from valid observations, including correct handling of empty/all-invalid groups.
- Using a method that actually implements the intended calculation, rather than merely entering expected numbers.
- Interpreting the short observation window with an appropriate limitation.
- Explaining the reasoning and identifying plausible failure cases.

Expected numerical values are useful checks, but they are not a substitute for evaluating the submitted method. If method correctness is not machine-gradable, a reviewed human rubric or a deliberately limited claim is required.

## Validation work required before progression use

1. **Content evidence:** subject-matter experts review objective coverage, task relevance, scientific assumptions, expected methods, answer tolerances, and rubric criteria.
2. **Response-process evidence:** inspect whether learners solve the intended problem using the intended reasoning, rather than exploiting answer checks, copying code, or guessing expected values.
3. **Scoring reliability:** test rubric clarity and consistency across reviewers; resolve disagreements and document acceptable alternative methods.
4. **Internal structure:** only aggregate dimensions that the construct model justifies. Keep quiz recognition, practical execution, method correctness, assistance, retention, and transfer distinct until evidence supports any relationship.
5. **Relations to other variables:** compare practical results with relevant external demonstrations or expert ratings, using a prespecified rationale; do not use correlations alone as proof.
6. **Fairness and accessibility:** check whether language, device/runtime performance, disability-related barriers, prior coding exposure, or unnecessary interface demands distort the evidence. Do not treat extra debugging runs as lack of independence without evidence.
7. **Consequences and use:** pilot with a small exploratory cohort, inspect false-positive and false-negative interpretations, and keep all prototype signals out of high-stakes decisions and mastery calculations.

For retention, define the retrieval schedule and delay windows in advance, use new or appropriately parallel prompts, record feedback and retrieval conditions, and report the denominator and missing observations. For transfer, document what is held constant and what changes (context, surface features, data structure, representation, or task demand); distinguish near from farther transfer and score the intended underlying skill, not superficial similarity.

## Current permitted and prohibited interpretations

**Permitted**
- “A submission was saved with a successful code execution.”
- “The learner used zero recorded hints and two or fewer code runs.”
- “Entered numerical values matched the activity's expected values.”
- “A later attempt was recorded after the configured time interval.”
- “A separate rainfall task was submitted.”

**Not currently permitted**
- “The learner has mastered NumPy.”
- “The learner independently demonstrated the objective.”
- “The learner retained the skill for seven days.”
- “The learner transferred the skill to unfamiliar environmental problems.”
- “The learner's proficiency increased” or “the system adapted successfully.”

## Alignment with the learning cycle

| Learning-cycle stage | Current support | Remaining evidence gap |
| --- | --- | --- |
| Instruction and examples | Curriculum lesson and starter code | Expert review of instructional completeness |
| Supported practice | Hints, code runs, drafts | Assistance taxonomy validity |
| Independent performance | Submission with successful current run and written responses | Task-specific method/result rubric |
| Feedback and correction | Runtime output/errors and entered-value checks | Diagnostic feedback tied to error models and rubric |
| Delayed retrieval | Timestamp-based attempt observations; separate quiz/review infrastructure | Scheduled practical retrieval, validated scoring, denominator |
| Transfer | Different rainfall dataset and task | Method validation, rubric, defined transfer distance, learner-level sampling |

## Non-negotiable implementation invariants

- Append-only evidence and replay validation remain authoritative for recorded events.
- Quiz, flashcard, lesson-check, and practical-assessment semantics remain distinct.
- No execution event is silently converted into correctness, mastery, or proficiency.
- Assistance counts remain descriptive until validated; more debugging is not automatically less independence.
- No prototype retention or transfer statistic changes readiness, mastery, or scheduling.
- Report observation units and denominators explicitly; do not call attempts independent learners.
- Preserve accessibility, privacy, and fair opportunity to demonstrate the intended skill.

## References

- American Educational Research Association, American Psychological Association, & National Council on Measurement in Education. (2014). *Standards for Educational and Psychological Testing*. https://www.testingstandards.net/
- Mislevy, R. J., Almond, R. G., & Lukas, J. F. (2004). *A Brief Introduction to Evidence-Centered Design* (CSE Report 632). https://cresst.org/publication/a-brief-introduction-to-evidence-centered-design/
- Pan, S. C., & Rickard, T. C. (2018). Transfer of test-enhanced learning: Meta-analytic review and synthesis. *Psychological Bulletin, 144*(7), 710–756. https://doi.org/10.1037/bul0000151
