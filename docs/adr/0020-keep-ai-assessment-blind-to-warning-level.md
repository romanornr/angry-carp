---
status: accepted
---

# Keep the AI assessment blind to the code's warning level

Angry Carp records two judgements of the same email: the code's warning level, computed from weighted findings, and the AI's concern level. Their agreement and disagreement is how we learn which signs matter and where each side errs. If the AI saw the code's warning level before judging, it would tend to adopt it, an anchoring effect, and the comparison would stop meaning anything.

The AI assessment therefore never receives the code's warning level, its score or its thresholds. It still receives the findings and evidence it receives today, because judging them is its job. Both levels are recorded side by side for every assessed email, and neither overwrites the other.

A single concern is still enough to request the AI assessment, as routing already requires in [ADR 0013](0013-route-assessment-by-concerns-and-coverage.md). An extra model call on a harmless email is an accepted cost of being careful.

Showing the AI's concern level to the operator, or combining both levels into one label, happens after the assessment and does not change this rule. Revisit it only with recorded comparisons showing that blind judgement adds no information.
