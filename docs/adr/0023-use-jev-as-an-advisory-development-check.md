---
status: accepted
---

# Use Jev as an advisory development check

Reviewing a rule port, a comment or a delegated report involves many small judgments with a fixed set of answers: does this implementation keep that exclusion, does this comment state a lasting fact. Jev, TypeSafe's decision model, answers such questions with probabilities, within a second, for a fraction of a cent. Eight hand-assembled reviews of the MQL port found real test gaps. Two of their confident answers were also wrong, and code inspection caught them.

The `tools/jev` workspace therefore runs Jev as a development tool, never as part of the product. Nothing in `core/`, `cli/` or `flue/` imports it, and lint rejects such imports. Each check builds its own state from the repository and asks a fixed, versioned set of questions. Code decides everything code can decide. Jev only answers judgments that code cannot make. Answers are advisory: the tool reports what needs a closer look and never fails a build. Tests, structural checks and review remain the acceptance evidence, because a confident answer is not proof.

Only repository code, public upstream rules and synthetic fixtures are sent. Repository code includes changes not yet committed or pushed, such as staged changes, because they are headed for this public repository. Email content never is, because TypeSafe's customer agreement lets it keep classifications and other telemetry derived from requests, and its service runs only in the United States.

The tool saves nothing by default, and its raw answers go to the terminal only on request. The same agreement forbids publishing benchmarks or performance information about the service, so Jev's accuracy on our checks stays out of committed documents. The tool reads its key only from the `JEV_API_KEY` environment variable. It is a dedicated key with a spending limit, separate from any key the Flue agent uses.
