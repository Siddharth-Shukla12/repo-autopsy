# Repo Autopsy

## What this project is
Repo Autopsy diagnoses abandoned open-source JavaScript/npm projects and produces a plan to revive them.
A user pastes a public GitHub repository URL and gets:

1. A **death certificate**: time of death (last commit), ranked causes of death, and a vital-signs score (0-100).
2. A **coroner's report**: a short, readable narrative of why the project died.
3. A **revival plan**: a downloadable Markdown plan (`REVIVAL.md`) of ordered upgrade tasks, safest change first, that a developer or any AI coding agent can follow. An optional export in Kiro spec format (`requirements.md`, `design.md`, `tasks.md`) is a stretch goal.

**Who it is for:** developers who depend on an open-source package and need to know if it is safe to keep using; developers adopting an abandoned project; anyone assessing open-source supply-chain risk.

**The problem:** companies quietly depend on packages nobody maintains. Abandoned packages accumulate known vulnerabilities and deprecated dependencies and can be taken over by malicious actors. Dependabot, Renovate and Snyk maintain *live* projects one update at a time; Repo Autopsy diagnoses a *dead* project as a whole and produces an ordered revival plan.

## Core principle: facts from code, prose from AI
- Every fact (dates, versions, deprecations, vulnerabilities, scores, task order) comes from real data (GitHub API, npm registry, OSV.dev) processed by deterministic code.
- The AI (Amazon Bedrock, Amazon Nova Lite) only writes narrative text: the coroner's report and a short explanation per revival task.
- AI output is always validated: it must match a strict zod schema and may only reference packages present in the verified findings. Invalid output is rejected; the autopsy still completes without the narrative.
- Never present an AI-generated claim as a fact. The tool reports risk signals; it does not "detect attacks".

## About the developer (how to work with me)
I am experienced in C#/.NET, Java/Spring Boot, Kafka and React, but new to TypeScript, AWS CDK, SQS and Bedrock. A main goal of this project is to learn them.
- When introducing a new or non-obvious pattern (CDK constructs, IAM grants, SQS event sources, DynamoDB conditional writes, zod, fast-check), add a brief comment explaining *why*.
- Prefer small, reviewable changes. Explain what you changed and why in a few lines.
- If I ask to write a piece myself (for example scoring or task ordering), review my code instead of rewriting it.
- Do not add dependencies or AWS services beyond the stack below without asking.

## Version 1 scope
- Public GitHub repos with a root `package.json` only.
- Direct dependencies only (`dependencies` and `devDependencies`), capped at 100.
- Per dependency: latest version, version gap (major/minor/patch behind), deprecation status, known vulnerabilities with severity.
- Repo level: last commit date, archived flag, required Node version (`engines`), presence of CI config.
- 2-3 preloaded sample repos for one-click demos.
- Results cached for 24 hours per repo.

**Out of scope for v1:** accounts, private repos, transitive dependencies, non-npm ecosystems, monorepos with multiple package.json files, auto-opening pull requests, running the target repo's tests, dependency fan-out across multiple workers (planned for v2).

## Architecture (v1)
```
React + TS UI (Netlify)
  -> API Gateway HTTP API
       POST /autopsies   -> Submit Lambda  -> DynamoDB (job, status QUEUED) -> SQS autopsy queue
       GET  /autopsies/{id} -> Status Lambda -> DynamoDB
  SQS autopsy queue -> Autopsy Worker Lambda:
       1. GitHub API: repo facts + package.json
       2. npm registry + OSV.dev: check each dependency (max 5 concurrent, in-process)
       3. core: score, rank causes, build ordered revival tasks
       4. Bedrock (Nova Lite): narrative; validate with zod + grounding check
       5. core: render REVIVAL.md
       6. DynamoDB: save result, status DONE
```
v2 (planned): split step 2 into a dependency queue with fan-out workers and a fan-in counter using idempotent conditional writes.

## Stack
- **TypeScript** everywhere, `strict: true`. No `any`; use `unknown` and narrow.
- **npm workspaces**: `packages/core`, `packages/backend`, `packages/frontend`.
- **Node.js 22** on Lambda.
- **AWS CDK v2** (TypeScript, `aws-cdk-lib`). Lambdas use `NodejsFunction` (esbuild).
- **API Gateway HTTP API**.
- **SQS** standard queue with a dead-letter queue (maxReceiveCount 3).
- **DynamoDB**: single table, on-demand, TTL on attribute `ttl`.
- **SSM Parameter Store** SecureString for the GitHub token. Never in code, committed files or the frontend.
- **Bedrock** via `@aws-sdk/client-bedrock-runtime` Converse API. Model ID from env var `BEDROCK_MODEL_ID` (Amazon Nova Lite; may need an inference profile ID like `us.amazon.nova-lite-v1:0`). Low temperature.
- **Frontend**: React + Vite + TypeScript + Tailwind, hosted on Netlify. API URL from `VITE_API_URL`.
- **zod** for all external data (requests, queue messages, third-party responses, Bedrock output).
- **semver** for all version parsing and comparison. Never compare versions as strings.
- **Vitest** + **fast-check** (property-based tests).
- **JSZip** in the browser if a multi-file download is needed.
- **Region**: us-east-1.

## External APIs
- GitHub REST API (token from SSM).
- npm registry: `https://registry.npmjs.org/<package>` (no auth).
- OSV.dev: `POST https://api.osv.dev/v1/query` (no auth, ecosystem `npm`).
Every external call: timeout, zod-validated response, typed failure result instead of thrown strings.

## Architecture rules
- Submit returns immediately; slow work happens only in the queue-triggered worker.
- The worker must be safe to run twice for the same message (SQS delivers at least once): writing results is idempotent.
- Limit outbound concurrency (max 5 in-flight dependency checks) to respect npm and GitHub rate limits; set worker reserved concurrency low.
- If Bedrock fails or returns invalid output, the autopsy still completes with facts only and the UI says the narrative is unavailable.

## Security rules
- Least privilege via CDK grant methods (`table.grantReadWriteData(fn)`, `queue.grantSendMessages(fn)`); never wildcard IAM policies. Bedrock permission scoped to the configured model.
- Validate the GitHub URL strictly (`https://github.com/<owner>/<repo>`) before any work.
- CORS restricted to the frontend origin (plus localhost in dev).
- Caps: max 100 dependencies, request size limits, API throttling.
- Never log tokens or full third-party responses.

## Project structure
```
repo-autopsy/
  CLAUDE.md
  packages/
    core/                 pure logic, NO AWS imports
      src/
        github/           parse repo URL, parse package.json
        deps/             version gap, deprecation and vulnerability normalization
        scoring/          causes of death ranking, vital-signs score
        revival/          revival tasks and safe-first ordering
        narrative/        Bedrock output schema and grounding validator
        render/           REVIVAL.md rendering
        types.ts          shared domain types and zod schemas
      test/               *.test.ts and *.property.test.ts mirroring src
    backend/
      bin/                CDK app entry
      lib/                CDK stack
      src/handlers/       submit.ts, status.ts, autopsy-worker.ts
      src/adapters/       dynamodb, sqs, github, npm, osv, bedrock clients
    frontend/
      src/components/     DeathCertificate, DependencyTable, ProgressView, SampleRepos
      src/api/            typed API client
  samples/                preloaded sample repos
  docs/
    design.md             architecture, trade-offs, scaling notes (10,000 repos/day)
    decisions.md          short decision records
  LICENSE (MIT)
  README.md
```
Boundaries: `core` never imports from `backend`, `frontend` or `@aws-sdk/*`. Third-party API calls live only in `backend/src/adapters`. Handlers are thin: parse, call core, persist, respond.

## Naming
Files kebab-case; types and React components PascalCase; functions and variables camelCase.

## Status lifecycle
`QUEUED` -> `FETCHING_REPO` -> `CHECKING_DEPS` -> `SYNTHESIZING` -> `DONE`; any stage may go to `FAILED` with a human-readable `errorMessage`.

## Contracts
- SQS autopsy queue message: `{ autopsyId: string, owner: string, repo: string }`
- `POST /autopsies` body `{ repoUrl }` -> `{ autopsyId }` (returns cached id if fresh)
- `GET /autopsies/{id}` -> `{ status, progress: { completed, total }, result?, errorMessage? }`

## DynamoDB keys (single table)
| PK | SK | Contents |
|---|---|---|
| `AUTOPSY#<id>` | `META` | repoUrl, owner, repo, status, totalDeps, completedDeps, createdAt, ttl |
| `AUTOPSY#<id>` | `RESULT` | death certificate, findings, narrative (optional), REVIVAL.md content |
| `REPO#<owner>/<repo>` | `LATEST` | latest autopsyId, ttl 24h (cache pointer) |

## Property-based test targets
- Vital-signs score always within 0-100.
- Revival tasks always in safe-first order (patch < minor < replace deprecated < major < Node upgrade).
- Grounding validator never accepts a task or claim naming a package not in the findings.
- Every revival task appears in the rendered REVIVAL.md.
- Version-gap calculation is consistent with `semver` for any valid version pair.

## Commands
- Install: `npm install`
- Test core: `npm test -w core`
- Test all: `npm test --workspaces`
- Deploy backend: `npx cdk deploy` (from `packages/backend`)
- Frontend dev: `npm run dev -w frontend`
- Environment: Windows + PowerShell. Use cross-platform npm scripts; no bash-only syntax.
