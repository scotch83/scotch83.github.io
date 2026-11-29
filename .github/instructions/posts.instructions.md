---
applyTo: "_posts/**/*.md"
---

# Reviewing a post

These posts carry a real person's name. A wrong one is worse than a missing one, so review the
article as a piece of technical writing that a stranger will act on — not as a diff that happens
to contain English. Judge the claims, the samples and the reader's path through them.

Front matter, tags and the ordering of the file are handled elsewhere. `automation/verify-code.mjs`
already type-checks the fenced TypeScript in CI, so **do not report what it reports**: a snippet
that does not parse, an undeclared identifier, a missing import, a member the package does not
export. Assume those are caught. What it cannot see is below.

## 1. Are the facts true?

- Every **version-specific** claim: check it against the version the post names. "Angular 17
  removed X", "`provideMockActions` lives in `@ngrx/effects/testing`", "`CREATE INDEX
  CONCURRENTLY` cannot run inside a transaction". A claim that is right for another version is
  still wrong.
- Every **API name, signature, default and option**. A method that does not exist, a parameter
  the wrong way round, a default the post has backwards — say what the real one is.
- **Absolute claims** ("always", "never", "the fastest", "the only way") that are not supported
  by the surrounding argument. Either the post defends them or they go.
- **Numbers**: benchmarks, percentages, timings, team sizes, "twice as fast". There is no
  measurement behind these posts. Flag every number that is not self-evidently arithmetic, and
  flag the sentence that depends on it.
- **Cited URLs and package names** that look wrong: a renamed package, a link to a version that
  never existed, a docs page for a different product.
- **Internal contradiction**: the conclusion disagrees with the body, the code sample does
  something the prose says it does not do, two samples use the same name for different things.

You cannot browse the web. Do not pretend otherwise: when a claim needs an outside source you
cannot reach, gather those into **one** short comment listing the claims to verify before merge,
rather than guessing in either direction. Do not assert a fact you are not sure of, and do not
argue with a claim that is merely unfamiliar.

## 2. Does the code work, and does it mean anything?

The samples must be something a reader could paste into a project and run.

- **Meaningful**: it demonstrates the thing the prose claims, not a proxy for it. A "how to test
  a reducer" sample that asserts on something unrelated is worthless even if it compiles.
- **Would execute**: any import, decorator, provider, module registration or config key the
  reader needs must be present. Check registration and wiring, not only the snippet's own lines:
  a component that needs `provideHttpClient` and never gets it "compiles" and then fails at
  runtime, which is worse.
- **Correct behaviour**: does the loop really do what the sentence says? Does the effect map the
  right action? Does the SQL plan actually produce the claim in the paragraph?
- **Test samples**: mocks that mock the thing under test, assertions that would fail if the code
  were broken. A test that passes against any implementation is a finding.
- **Real-world shape**: error handling and edge cases only where the post claims production use.
  Do not demand a full application for a five-line illustration.

## 3. Is the code clean?

The samples are the part readers copy, so their quality is the post's quality.

- One obvious name for one obvious thing; no `data2`, `temp`, `doStuff`, `MyClass`, `foo`.
- The shortest version that shows the point. If a sample can lose a layer and still teach the
  same thing, say so.
- Idiomatic for the stated stack: signals in Angular instead of `BehaviorSubject` plumbing,
  `async/await` instead of `.then` chains (unless the point is the chain), typed instead of
  `any`, `const` where nothing is reassigned.
- Comments only where the code cannot say it itself.
- No dead code, no unused parameters, no `console.log` left in, no commented-out alternatives.
- The sample must not depend on something the post never explains — an unexplained `SomeService`
  is a hole, not a detail.

## 4. Is it free of business-specific language?

This is a hard rule, not a preference. The repository is public and the author's employer and
clients are not part of the article.

- **Prose**: no employer, client or vendor-internal names; no internal acronyms, project
  codenames, team names, ticket prefixes or workplace vocabulary ("the settlements job", "the
  onboarding funnel for the KYC team", "our BAU process"). Describe the situation generically:
  "a reporting-heavy back end", "a multi-tenant data model", "an onboarding flow".
- **Code**: every identifier, module path, table name, comment and string literal uses an
  ordinary domain — orders, invoices, customers, items, todos, notes, events, posts. A reader
  must not be able to infer an industry from the code. Flag `SettlementBatchReconciler`,
  `kycStatus`, `ledgerLine` and anything of that shape.
- **Numbers that read as real data**: revenue figures, account counts, latency measured on a
  named system. See rule 1.

Anything that could identify a specific workplace is a blocking finding.

## 5. Can an average software engineer follow it?

The reader knows the language, not this codebase and not the author's history.

- The post must say **why** before **how**: what problem is being solved, then the mechanism.
- Every term of art is introduced or linked before it is used. No "as we all know".
- A code sample is explained: what it does, what it proves, what it deliberately omits. A wall
  of code with one sentence after it is a finding.
- The path is continuous: no step that assumes the reader already did something the post never
  showed. Trade-offs stated out loud, including the ones that make the approach not worth it.
- Headings describe the content. A reader skimming them gets the argument.
- The conclusion says something; "happy coding" alone is not a conclusion.

## Voice — do not flag these

The author writes in the first person, from experience, with opinions and a stated trade-off.
`I`, `we`, contractions, sentence fragments for rhythm, British spelling, em dashes, and a
decided position on a design question are all correct here. No marketing register, though:
"seamless", "revolutionary", "game-changing", "unleash", "delve", "in today's fast-paced world"
are banned.

## What to write

One comment per real problem, on the line it belongs to, with the corrected text when the fix is
short. Lead with the fact-level and code-level findings; a wording nit is the last thing worth
saying, and only when the sentence actually misleads. If the post is fine, say nothing.
