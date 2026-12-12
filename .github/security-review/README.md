# Claude review

`review.mjs` reviews one pull request with Claude for security defects and
for correctness, and posts the result back on GitHub: one review with an
inline comment per finding, each labelled `[security]` or `[code]`, and two
check runs named **Claude Security Review** and **Claude Code Review**. It
runs from `.github/workflows/security-review.yml` when `CI` passes on the
head of an open, non-draft pull request against `main` or `release/**`. CI
runs when a pull request opens, receives a push, reopens or leaves draft, so
each of those leads to a review once CI is green; a red or cancelled CI run
starts none.

It runs Claude Code headless (`claude -p`, the `@anthropic-ai/claude-code`
package pinned in `package.json`) signed in with the owner's Claude
subscription, so reviews count against the Max plan's usage limits rather
than an API credit balance. The API key path is kept as a fallback: when
`CLAUDE_CODE_OAUTH_TOKEN` is not set, the same run uses `ANTHROPIC_API_KEY`.

The workflow is started by `workflow_run` when `CI` completes. GitHub always
runs that trigger from the default branch's copy of the workflow, so the
reviewer, its dependencies and its tests never come from the pull request,
which is checked out into `head/` where it is only read. The run finds the
pull request whose head is the commit CI tested; when the PR has moved on,
is a draft or has none, it stops without reviewing. A PR therefore cannot
change what the checks report about itself, and the handbook text in the
system prompt is read from the base commit, not the head. The cost is that a
change to the reviewer is not exercised by its own PR: test it with
`workflow_dispatch` on the branch that carries it, with the PR's number. The
trigger was `pull_request_target` until December 2026; every run under it
failed at startup from 3 December with no change in the repository.

How a review runs:

1. The diff between the merge base and the head is built for the source
   files the change touches, deletions included. Tests, generated files,
   lockfiles, docs other than `AGENTS.md` and `public/` are left out.
2. A model is picked from the diff (`planModel` in `lib.mjs`):
   - **deep** → `claude-opus-5-5` when any file matches a sensitive path
     (auth, Supabase clients, the v1 helpers, the proxy, migrations, public,
     v1, Den, buyer, auth, billing, credits, admin and WhatsApp routes, any
     webhook or cron route, WhatsApp webhook and
     crypto code, billing and credits, the Go ingress, the queue worker,
     `.github/`, deployment config), when the diff itself touches auth,
     policy or secret code (`SECURITY DEFINER`, `service_role`, a policy
     statement, `is_account_member`/`is_account_writer`, the auth wrappers,
     the server-only secrets), when the diff exceeds 40k characters, or when
     more than 15 files change;
   - **light** → `claude-haiku-5-5` for a diff under 3k characters across at
     most three files with no route, page, layout or sensitive path and no
     `supabaseAdmin(` call; a service-role query holds a small diff at the
     standard tier instead;
   - **standard** → `claude-sonnet-5-5` for everything else.
     `workflow_dispatch` takes a `model` input (`auto`, `opus`, `sonnet`,
     `haiku`) that overrides the choice, as does `REVIEW_MODEL` in the
     environment.
   - **rereview** → `claude-sonnet-5-5` when the pull request already carries
     a completed review. Every run uploads its findings as the
     `claude-review-result-pr<number>-<head sha>` workflow artifact
     (`review-result.json`, 30 days). A `workflow_run` run is recorded
     against the default branch's commit rather than the PR head, so for
     each earlier commit the script first looks the artifact up by that
     name across the repository and checks the run that uploaded it, then
     falls back to the runs listed for that commit, whose artifact is the
     older plain `claude-review-result`. The script walks the PR's commits from the newest backwards (at
     most 30) for one with a successful `pull_request_target` or
     `workflow_run` run of
     `.github/workflows/security-review.yml` that GitHub associates with
     this PR alone (a `workflow_run` run is recorded against the default
     branch's commit, so its pull request list says nothing about this PR
     and is ignored; its result must instead record this PR, that head and
     this PR's current base branch), whose base
     is this PR's current base branch and which
     started after the PR's last base-branch change (read from the PR's
     timeline, since a run under an earlier base ran that base's workflow
     file), downloads
     that run's artifact (unpacked in memory through `funzip`, never written
     to disk) and accepts it only if it names this PR and that head. Check
     runs, comments and statuses are not consulted for this: a same-repo PR
     workflow can post those, but it cannot produce a `pull_request_target`
     or `workflow_run` run, which always execute a base or default branch's
     workflow file. A
     `workflow_dispatch` run never counts, because a dispatch whose head is a
     PR commit ran the PR branch's own copy of the workflow, and a run
     started by a second PR from the same branch into another base never
     counts either. It then reviews the PR's files that changed between that
     commit and the head, plus any file the PR has gained since that review;
     when a file the earlier review covered has been reverted out of the PR,
     every PR file is reviewed again and the prompt names the reverted
     files, since another file may have depended on the reverted change.
     The diff it shows is those files' full pull-request diff, and the other
     files are listed so the model can read them. Every finding of the
     earlier review is listed in the prompt, and the model is told to report
     each one again, reading its file when it is not in the diff, unless the
     code no longer has the problem; a finding it omits is treated as fixed,
     so a fix that lands in a different file from the one a finding is
     anchored to can clear it. The deep triggers still apply to that delta: a
     fix that touches a migration or auth code goes to Opus. When no reviewed
     file changed and nothing else did either, or no earlier finding is open,
     the earlier findings are carried over unchanged, minus those in a file
     that has left the PR since, they alone decide the checks, and no model is
     called. When only unreviewed files changed (a test, a generated file) and
     earlier findings are open, the model runs with no diff, the changed
     files named, and the earlier findings to confirm or clear, since the fix
     for a missing regression test is a test file.
     `REVIEW_SCOPE=full` forces a full review. A `workflow_dispatch` run
     defaults to `full`; `scope=auto` dispatched from `main` re-reviews a PR
     against its last trusted result. The re-review path
     cannot be exercised by a dispatch on the PR's own branch, since such a
     run's result is never trusted as a prior review.
3. Claude reads the diff with the handbook's engineering and security
   sections from the base commit's `AGENTS.md`, then reads files and
   searches the head checkout with two read-only tools to confirm who calls
   the changed code, what guards it and what its other callers expect. The
   correctness pass also reads the `FEATURE_MANIFEST.json` entries of the
   features the change touches. The two tools, `read_file` and
   `search_code` (`tools.mjs`), are served to Claude Code by a stdio MCP
   server (`tools-server.mjs`); every built-in Claude Code tool is turned
   off (`--tools ""`), and permission mode `dontAsk` refuses anything but
   those two.
4. It returns both kinds of finding as one structured report, validated
   against `REPORT_SCHEMA` through `--json-schema`. Each finding names a
   kind, a file, a line, a severity, the concrete path to the harm or wrong
   result, and the smallest fix.
5. Findings on lines inside the diff become inline review comments; the
   rest go in the review body. A finding already posted on an earlier
   commit is not repeated: every comment carries a hidden key the next run
   reads back.
6. Each check run concludes `success` with no findings of its kind,
   `neutral` with only low or medium ones, and `failure` with a high or
   critical one. The checks are not in the required `CI` gate; the handbook
   makes a finding a merge blocker until it is fixed or answered on its
   thread. The summary of each check names the model, the tier and why it
   was chosen, the token usage and what the run would cost at API prices;
   on the subscription nothing is billed per run, so read that figure as a
   measure of how much of the plan's usage a review takes.

Secrets and limits:

- `CLAUDE_CODE_OAUTH_TOKEN` is a repository secret holding a long-lived
  subscription token, made once with `claude setup-token` by the plan's
  owner. `ANTHROPIC_API_KEY`, a Console key, is used only when that secret
  is absent. The script never prints either, refuses to post a report that
  contains one, and hands Claude Code no other secret: it runs with only
  `PATH`, a fresh empty `HOME` and the credential in its environment, from
  an empty working directory, with `--setting-sources user` and
  `--strict-mcp-config`, so no `.claude/` settings, hooks, `CLAUDE.md`,
  skills or `.mcp.json` from the pull request are loaded.
- `GITHUB_TOKEN` needs `pull-requests: write` and `checks: write`. Pull
  requests from forks are skipped because they cannot read the secret, and
  a `workflow_dispatch` run refuses a fork's head for the same reason.
  A release PR is reviewed like any other, on its combined diff: that is
  where a conflict fix or a push straight to the release branch, which no
  member PR covered, first shows up.
- `read_file` resolves symlinks and refuses any path that lands outside the
  checkout or inside `.git` or `node_modules`, so a committed symlink cannot
  hand the model the runner's environment or the checkout's credentials.
  Both checkouts run with `persist-credentials: false`, so neither holds a
  token while the model reads it.
- Deleted source files stay in the diff: removing an authorization wrapper
  or a webhook check is exactly the change the review exists to catch.
  Findings on a deleted file go in the review body, since no line of it
  remains to comment on.
- `REVIEW_MODEL` (default `auto`), `REVIEW_SCOPE` (default `auto`),
  `REVIEW_RESULT_PATH` (default `review-result.json`), `REVIEW_MAX_TURNS`
  (default 40) and `REVIEW_MAX_DIFF_CHARS` (default 160000) bound a run.
  The token needs `actions: read` to list runs and download the artifact. Tool output is
  clipped, file reads are capped at 400 lines, and Claude Code caches the
  system prompt and the growing conversation across turns. A run that ends
  without a report (turn limit, rate limit, refusal or a 25-minute timeout)
  posts both checks as `failure` with the reason.
- A busy day of pushes shares the plan's usage limits with the owner's own
  Claude use; when a limit is hit the run fails with the API error in the
  check summary, and the review can be re-run once the limit resets.

Run `npm test` in this directory for the pure helpers and the two tools;
`node --test` also runs in the workflow before every review.
