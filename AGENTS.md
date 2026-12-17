# Repository instructions

## Delivery workflow

For every completed, tested code change, publish the changes to this GitHub repository rather than delivering only a local ZIP. Inspect the current branch and existing changes first; preserve unrelated work and never force-push. Use focused commits and include updated regression tests and documentation when applicable. Keep README.md (English) and README.zh-TW.md consistent, preserve the AI-generated project disclosure, and update the changelog and version when releasing a new version.

For commits containing ChatGPT-generated changes, include this commit-message trailer:

```text
Co-authored-by: ChatGPT <noreply@openai.com>
```

Report the test results, commit SHA, branch, and whether the push was verified. If access or tooling prevents a push, state that explicitly and provide a reproducible way to publish the exact changes. Do not publish personal browser traces, credentials, cookies, or private logs unless explicitly authorized. Do not claim a live integration test was performed when only offline testing was possible.

## Project scope

Focus on single-series revision discovery, patch reading, and threaded discussion. Cross-series relationship graphs are out of scope unless the maintainer requests them.
