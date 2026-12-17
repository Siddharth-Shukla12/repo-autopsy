import { z } from 'zod';

export const AutopsyStatusSchema = z.enum([
  'QUEUED',
  'FETCHING_REPO',
  'CHECKING_DEPS',
  'SYNTHESIZING',
  'DONE',
  'FAILED',
]);
export type AutopsyStatus = z.infer<typeof AutopsyStatusSchema>;

const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low']);
export type Severity = z.infer<typeof SeveritySchema>;

export const VulnerabilitySchema = z.object({
  id: z.string(),
  severity: SeveritySchema,
  summary: z.string(),
});
export type Vulnerability = z.infer<typeof VulnerabilitySchema>;

export const DependencyFindingSchema = z.object({
  name: z.string(),
  installedVersion: z.string(),
  latestVersion: z.string(),
  // How many major/minor/patch versions behind the installed version is
  versionGap: z.object({
    major: z.number().int().min(0),
    minor: z.number().int().min(0),
    patch: z.number().int().min(0),
  }),
  deprecated: z.boolean(),
  vulnerabilities: z.array(VulnerabilitySchema),
});
export type DependencyFinding = z.infer<typeof DependencyFindingSchema>;

export const CauseOfDeathSchema = z.object({
  rank: z.number().int().min(1),
  cause: z.string(),
  detail: z.string(),
  severity: SeveritySchema,
});
export type CauseOfDeath = z.infer<typeof CauseOfDeathSchema>;

export const DeathCertificateSchema = z.object({
  timeOfDeath: z.string(),         // ISO-8601 date of last commit
  vitalSignsScore: z.number().int().min(0).max(100),
  causesOfDeath: z.array(CauseOfDeathSchema),
});
export type DeathCertificate = z.infer<typeof DeathCertificateSchema>;

export const RevivalTaskTypeSchema = z.enum([
  'patch',
  'minor',
  'major',
  'replace-deprecated',
  'node-upgrade',
]);
export type RevivalTaskType = z.infer<typeof RevivalTaskTypeSchema>;

export const RevivalTaskSchema = z.object({
  id: z.string(),
  order: z.number().int().min(1),
  type: RevivalTaskTypeSchema,
  package: z.string(),
  fromVersion: z.string(),
  toVersion: z.string(),
  explanation: z.string(), // AI-generated narrative
});
export type RevivalTask = z.infer<typeof RevivalTaskSchema>;

export const AutopsyResultSchema = z.object({
  deathCertificate: DeathCertificateSchema,
  findings: z.array(DependencyFindingSchema),
  narrative: z.string().optional(), // AI-generated coroner's report; absent if Bedrock fails
  revivalTasks: z.array(RevivalTaskSchema),
  revivalMd: z.string(),
});
export type AutopsyResult = z.infer<typeof AutopsyResultSchema>;

// SQS queue message shape
export const QueueMessageSchema = z.object({
  autopsyId: z.string().uuid(),
  owner: z.string().min(1),
  repo: z.string().min(1),
});
export type QueueMessage = z.infer<typeof QueueMessageSchema>;

// API request / response shapes
export const SubmitRequestSchema = z.object({
  repoUrl: z
    .string()
    .regex(
      /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
      'Must be https://github.com/<owner>/<repo>'
    ),
});
export type SubmitRequest = z.infer<typeof SubmitRequestSchema>;

export const SubmitResponseSchema = z.object({ autopsyId: z.string().uuid() });
export type SubmitResponse = z.infer<typeof SubmitResponseSchema>;

export const StatusResponseSchema = z.object({
  status: AutopsyStatusSchema,
  progress: z.object({
    completed: z.number().int().min(0),
    total: z.number().int().min(0),
  }),
  result: AutopsyResultSchema.optional(),
  errorMessage: z.string().optional(),
});
export type StatusResponse = z.infer<typeof StatusResponseSchema>;
