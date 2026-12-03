---
name: nit-loop
description: Delegate implementation or planning to a builder and independently review its work until only nitpicks remain. Use for requests such as "review loop", "nit loop", or "loop it until nits". Use GPT-6.2 Sol for both roles unless the user requests another model.
---

# Nit loop

One builder owns the changes. One independent reviewer reviews an exact
revision at a time and verifies later fixes. The lead briefs both agents,
rules on findings, and verifies the final result.

In OpenCode, use the subagent tool with `model: "openai/gpt-6.2-sol"` for
each new builder and reviewer unless the user explicitly requests another
model. Save their session IDs and resume those same sessions between rounds.
If the requested model is unavailable, report it instead of silently using
another model.

## Choose the workflow

| User request | Workflow |
| --- | --- |
| **Review loop** | The builder produces the requested work; a fresh reviewer reviews it. The builder applies accepted findings and the reviewer verifies each round. |
| **Nit loop** | The reviewer starts with existing work. The lead identifies the change owner before forwarding accepted findings. |

For a plan-only request, the builder edits the plan and the reviewer checks
it against the agreed scope and the repository. Do not implement the feature
or run application checks unrelated to the document.

## Builder brief

- Give the checkout path, branch, base revision, requested outcome, fixed
  requirements, and files the builder may edit.
- Follow repository instructions. Keep changes to the requested scope.
  Commit by explicit pathspec when the repository calls for commits. Preserve
  existing changes and signing; do not push or stash.
- State the targeted, repository-appropriate checks. Use foreground checks and
  avoid rerunning broad checks the lead will run.
- Ask the builder to report the result, commit SHAs, checks, decisions, and
  blockers in its final message before going idle.

## Reviewer brief

- Start with a fresh reviewer. Give the exact base and head revisions and
  allowed paths, the agreed requirements, and the checks the lead has
  actually run. If the checkout has unrelated work, make the review range
  explicit and leave that work out of the review.
- Review for correctness, missed or changed requirements, and conflicts with
  the real system. Verify findings from the reviewed tree or authoritative
  sources; mark unsupported concerns as unverified. For a plan, also check
  that scope boundaries, recovery behavior, and acceptance criteria are clear.
- Ask for `BLOCKER`, `SHOULD`, and `NIT` findings with `file:line` references
  and one final `VERDICT:` line: `BLOCKER`, `SHOULD-FIX`, or `NITPICKS ONLY`.
  The reviewer does not edit files. Request a final message before it goes idle.

## Review rounds

1. Read the review and decide which findings to accept, amend, or skip.
2. Send the accepted findings to the same builder and wait for its report.
3. Check the latest revision and resume the same reviewer with the updated
   range, the fixes, and the reasons for any findings you declined.
4. Repeat until the reviewer reports `NITPICKS ONLY`. Apply worthwhile nits
   when they clarify the requested work; note any substantive findings left open.

Keep only one writer on the scoped files. Even when unrelated changes remain in
the checkout, verify the scoped files match the revision under review. If the
agents ask for a new product decision or progress is blocked, surface that to
the user.

## Closing

Run the applicable final checks once on the final revision, or verify the
document and its links for a plan-only request. Report the outcome, reviewed
revision or commits, final verdict, and any checks still needing a person or
an in-game environment. Do not push unless the user asks.
