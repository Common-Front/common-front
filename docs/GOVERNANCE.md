# Governance

## Subject lists

Reports name an **agency** or an **organized group** from lists the operator maintains (`node server/cli.js load-subjects file.json`; format in `examples/subjects.json`).

- Agency entries are public institutions.
- **Every group entry must cite a public source.** Use a court record, a government report, or a recognized research organization's published listing, with URL and date. The CLI refuses groups without a `source`, and the source is shown to users.
- Reporters can choose "Unlisted organized group" when they're not sure. Reviewers must not assign a listed group without evidence.
- Adding or removing a group should be a documented decision with at least two administrators, logged in your changelog.

## Reviewers

- Recruited, trained, and bound by a written code of conduct covering conflicts of interest, evidence handling, neutrality, and the safety rules.
- At least two administrators per deployment, so legal holds and appeals stay independent.
- Accounts are disabled (`cli.js disable-reviewer`) on departure; sessions end immediately.

## Transparency

Publish at least quarterly (`node server/cli.js transparency-report` drafts it for you):

- `/api/transparency` counters (reports received, verified, rejected, withdrawn, alerts created and retracted, appeals, deletions, active holds)
- your `config.js` overrides
- legal requests received, to the extent lawful
- the commit hash you are running

## Code integrity

- AGPL-3.0: hosted modifications must be published.
- No runtime dependencies, so audits cover this repository only.
- Tag releases, sign them, and run `npm test` in CI. Pin the Node version in deployment.
