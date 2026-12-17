import type { SQSEvent, SQSBatchResponse } from 'aws-lambda';
import { QueueMessageSchema } from '@repo-autopsy/core';
import type { AutopsyResult } from '@repo-autopsy/core';
import { updateAutopsyStatus, saveAutopsyResult } from '../adapters/dynamodb';

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Fake result — stands in for real GitHub/npm/OSV/Bedrock data until those
// adapters are wired up. Every field matches the AutopsyResult schema so the
// frontend and test suite can exercise the full response shape right away.
// ---------------------------------------------------------------------------
const FAKE_RESULT: AutopsyResult = {
  deathCertificate: {
    timeOfDeath: '2021-03-14T00:00:00Z',
    vitalSignsScore: 12,
    causesOfDeath: [
      {
        rank: 1,
        cause: 'Critical vulnerabilities',
        detail: '3 critical CVEs in production dependencies',
        severity: 'critical',
      },
      {
        rank: 2,
        cause: 'Severely outdated dependencies',
        detail: '4 packages are 2+ major versions behind',
        severity: 'high',
      },
      {
        rank: 3,
        cause: 'Unmaintained for 3+ years',
        detail: 'Last commit was March 2021',
        severity: 'high',
      },
      {
        rank: 4,
        cause: 'Deprecated packages in use',
        detail: '"request" and "moment" are deprecated',
        severity: 'medium',
      },
      {
        rank: 5,
        cause: 'Outdated Node.js requirement',
        detail: 'engines.node requires ^12.x (EOL since 2022)',
        severity: 'medium',
      },
    ],
  },
  findings: [
    {
      name: 'lodash',
      installedVersion: '4.17.11',
      latestVersion: '4.17.21',
      versionGap: { major: 0, minor: 0, patch: 10 },
      deprecated: false,
      vulnerabilities: [
        {
          id: 'CVE-2021-23337',
          severity: 'high',
          summary: 'Command injection via lodash.template',
        },
      ],
    },
    {
      name: 'express',
      installedVersion: '3.21.2',
      latestVersion: '4.21.1',
      versionGap: { major: 1, minor: 0, patch: 0 },
      deprecated: false,
      vulnerabilities: [
        {
          id: 'CVE-2024-29041',
          severity: 'medium',
          summary: 'Open redirect in Express 3.x response.redirect()',
        },
      ],
    },
    {
      name: 'request',
      installedVersion: '2.88.2',
      latestVersion: '2.88.2',
      versionGap: { major: 0, minor: 0, patch: 0 },
      deprecated: true,
      vulnerabilities: [],
    },
    {
      name: 'async',
      installedVersion: '2.6.3',
      latestVersion: '3.2.6',
      versionGap: { major: 1, minor: 0, patch: 0 },
      deprecated: false,
      vulnerabilities: [
        {
          id: 'CVE-2021-43138',
          severity: 'high',
          summary: 'Prototype pollution via async.mapValues',
        },
      ],
    },
    {
      name: 'moment',
      installedVersion: '2.24.0',
      latestVersion: '2.30.1',
      versionGap: { major: 0, minor: 6, patch: 0 },
      deprecated: true,
      vulnerabilities: [],
    },
  ],
  narrative:
    'This package showed all the hallmarks of a slow fade: a flurry of ' +
    'activity in 2019–2020, a final commit in March 2021, and silence since. ' +
    'The critical lodash vulnerability was disclosed three months after the ' +
    'last commit, with nobody left to patch it. The deprecated "request" and ' +
    '"moment" packages indicate the author began a migration that was never ' +
    'finished. The good news: all five issues are well-understood and the ' +
    'upgrade path is mechanical rather than architectural.',
  revivalTasks: [
    {
      id: 'task-1',
      order: 1,
      type: 'patch',
      package: 'lodash',
      fromVersion: '4.17.11',
      toVersion: '4.17.21',
      explanation:
        'Patch-only bump; fixes CVE-2021-23337 (command injection in lodash.template). No API changes.',
    },
    {
      id: 'task-2',
      order: 2,
      type: 'replace-deprecated',
      package: 'request',
      fromVersion: '2.88.2',
      toVersion: 'got@14 or native fetch',
      explanation:
        '"request" is deprecated and unmaintained. Replace call sites with got (feature-rich) or Node.js built-in fetch (zero-dependency).',
    },
    {
      id: 'task-3',
      order: 3,
      type: 'replace-deprecated',
      package: 'moment',
      fromVersion: '2.24.0',
      toVersion: 'date-fns@3 or dayjs@1',
      explanation:
        'Moment is in maintenance mode. date-fns is tree-shakeable; dayjs is a drop-in with a 2 kB footprint.',
    },
    {
      id: 'task-4',
      order: 4,
      type: 'major',
      package: 'async',
      fromVersion: '2.6.3',
      toVersion: '3.2.6',
      explanation:
        'Major upgrade removes CVE-2021-43138. Breaking: async.mapValues callback signature changed — review usages.',
    },
    {
      id: 'task-5',
      order: 5,
      type: 'major',
      package: 'express',
      fromVersion: '3.21.2',
      toVersion: '4.21.1',
      explanation:
        'Express 4 migration guide covers the removed APIs. Fixes CVE-2024-29041 (open redirect).',
    },
  ],
  revivalMd: `# REVIVAL.md — fake-abandoned-package

Generated by Repo Autopsy · Vital-signs score: **12 / 100** (critical)

---

## Task 1 — Patch lodash (4.17.11 → 4.17.21)

Patch-only bump; fixes CVE-2021-23337 (command injection in lodash.template). No API changes.

\`\`\`sh
npm install lodash@4.17.21
\`\`\`

---

## Task 2 — Replace deprecated: request (2.88.2 → got@14 or native fetch)

"request" is deprecated and unmaintained. Replace call sites with got (feature-rich) or Node.js built-in fetch (zero-dependency).

---

## Task 3 — Replace deprecated: moment (2.24.0 → date-fns@3 or dayjs@1)

Moment is in maintenance mode. date-fns is tree-shakeable; dayjs is a drop-in with a 2 kB footprint.

---

## Task 4 — Major upgrade: async (2.6.3 → 3.2.6)

Major upgrade removes CVE-2021-43138. Breaking: async.mapValues callback signature changed — review usages.

\`\`\`sh
npm install async@3.2.6
\`\`\`

---

## Task 5 — Major upgrade: express (3.21.2 → 4.21.1)

Express 4 migration guide covers the removed APIs. Fixes CVE-2024-29041 (open redirect).

\`\`\`sh
npm install express@4.21.1
\`\`\`
`,
};

export const handler = async (event: SQSEvent): Promise<SQSBatchResponse> => {
  const failures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    try {
      const parsed = QueueMessageSchema.safeParse(JSON.parse(record.body));
      if (!parsed.success) {
        console.error('Malformed SQS message, skipping:', record.body);
        // Don't retry unparseable messages; let them fall to the DLQ naturally
        failures.push({ itemIdentifier: record.messageId });
        continue;
      }

      const { autopsyId } = parsed.data;

      // Walk through the status lifecycle with short delays to simulate I/O.
      // Real adapters will replace each wait() with actual API calls.
      await updateAutopsyStatus(autopsyId, 'FETCHING_REPO');
      await wait(1_000);

      await updateAutopsyStatus(autopsyId, 'CHECKING_DEPS', {
        totalDeps: FAKE_RESULT.findings.length,
        completedDeps: 0,
      });
      await wait(500);
      await updateAutopsyStatus(autopsyId, 'CHECKING_DEPS', { completedDeps: 2 });
      await wait(500);
      await updateAutopsyStatus(autopsyId, 'CHECKING_DEPS', {
        completedDeps: FAKE_RESULT.findings.length,
      });

      await updateAutopsyStatus(autopsyId, 'SYNTHESIZING');
      await wait(1_000);

      // saveAutopsyResult uses PutItem — idempotent if the worker runs twice
      await saveAutopsyResult(autopsyId, FAKE_RESULT);
      await updateAutopsyStatus(autopsyId, 'DONE');
    } catch (err) {
      console.error('Worker failed for record', record.messageId, err);
      failures.push({ itemIdentifier: record.messageId });
    }
  }

  // Returning batchItemFailures lets Lambda retry only the failed messages
  // rather than the whole batch. Works because batchSize is 1 in the CDK stack,
  // but keeping this here makes the handler correct for any future batch size.
  return { batchItemFailures: failures };
};
