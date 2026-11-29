# Reviewing this repository

A personal Jekyll blog (The Artisan) plus the automation that writes it. Two kinds of change
show up here, and they are reviewed differently.

## `_posts/*.md` — the editorial gate

Most posts arrive from `artisan-publisher`, an n8n pipeline that researches, drafts, fact-checks
and publishes them. A post pull request is therefore **the last chance to catch a bad article**
before it is on the author's own name. Review the prose as seriously as you would review code.

The full checklist for a post is `.github/instructions/posts.instructions.md`, which applies to
`_posts/**/*.md` automatically. The short version:

1. **Facts.** Every version number, API name, default, deprecation and behaviour claim has to be
   right for the version the post says it targets.
2. **Code.** Every sample has to be meaningful, correct, and a reader must be able to compile it.
3. **Craft.** Simple, clean, idiomatic code. No cleverness for its own sake.
4. **Anonymity.** No business-specific, employer-specific or client-specific language — not in
   prose, not in identifiers, not in comments.
5. **Coherence.** An average software engineer must be able to follow it start to finish.

## `automation/`, `scripts/`, `.github/workflows/` — the machinery

- `automation/verify-code.mjs` type-checks the fenced TypeScript in posts; **do not** repeat what
  it reports, and do not report the allowances it documents in `automation/README.md` as bugs.
- n8n Code nodes run in a restricted sandbox: `new URL()` is unreliable there, and `jsCode`
  survives `PUT /workflows` only if backticks and `${}` are absent or escaped.
- A sub-workflow must be published before a caller can activate, and callers must be deactivated
  before they are updated. `executeWorkflowTrigger` needs `inputSource: 'passthrough'`.
- Parsing model output is defensive on purpose (`automation/README.md`, "repair ladder"):
  trailing commas, fences and prose around JSON are expected, not a sign of sloppiness.
- Workflows must not fail the build for a cosmetic reason. A notification that cannot be sent is
  a warning, never a red run.

## How to report

- One comment per real problem, on the line it is about, with the replacement text when it is
  short. Say what is wrong, why it is wrong, and what to do.
- Rank by what would embarrass the author or break for a reader: a wrong fact or broken sample
  first, a confusing paragraph second, wording last.
- **Do not invent findings.** If a claim needs a source you cannot check from the diff, say so
  once, as a short list, rather than guessing in either direction.
- Do not comment on: the first-person voice, the post's opinions and trade-offs, British
  spelling, em dashes, front matter fields, or anything the post deliberately leaves out.
- A post that is good needs no review at all. Silence is a valid outcome.
