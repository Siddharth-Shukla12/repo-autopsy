import { describe, it, expect } from 'vitest';
import {
  AutopsyResultSchema,
  DeathCertificateSchema,
  SubmitRequestSchema,
} from '../src/types';

describe('DeathCertificateSchema', () => {
  it('rejects vitalSignsScore above 100', () => {
    const result = DeathCertificateSchema.safeParse({
      timeOfDeath: '2021-01-01T00:00:00Z',
      vitalSignsScore: 101,
      causesOfDeath: [],
    });
    expect(result.success).toBe(false);
  });

  it('rejects vitalSignsScore below 0', () => {
    const result = DeathCertificateSchema.safeParse({
      timeOfDeath: '2021-01-01T00:00:00Z',
      vitalSignsScore: -1,
      causesOfDeath: [],
    });
    expect(result.success).toBe(false);
  });

  it('accepts score at the boundaries 0 and 100', () => {
    for (const score of [0, 100]) {
      const result = DeathCertificateSchema.safeParse({
        timeOfDeath: '2021-01-01T00:00:00Z',
        vitalSignsScore: score,
        causesOfDeath: [],
      });
      expect(result.success, `score ${score} should be valid`).toBe(true);
    }
  });
});

describe('AutopsyResultSchema', () => {
  it('accepts a minimal valid result', () => {
    const result = AutopsyResultSchema.safeParse({
      deathCertificate: {
        timeOfDeath: '2021-01-01T00:00:00Z',
        vitalSignsScore: 50,
        causesOfDeath: [],
      },
      findings: [],
      revivalTasks: [],
      revivalMd: '# REVIVAL',
    });
    expect(result.success).toBe(true);
  });

  it('allows narrative to be absent', () => {
    const result = AutopsyResultSchema.safeParse({
      deathCertificate: { timeOfDeath: '', vitalSignsScore: 0, causesOfDeath: [] },
      findings: [],
      revivalTasks: [],
      revivalMd: '',
    });
    expect(result.success).toBe(true);
  });
});

describe('SubmitRequestSchema', () => {
  it('accepts a valid GitHub URL', () => {
    const r = SubmitRequestSchema.safeParse({ repoUrl: 'https://github.com/owner/repo' });
    expect(r.success).toBe(true);
  });

  it('rejects a URL with a trailing slash', () => {
    const r = SubmitRequestSchema.safeParse({ repoUrl: 'https://github.com/owner/repo/' });
    expect(r.success).toBe(false);
  });

  it('rejects a non-GitHub URL', () => {
    const r = SubmitRequestSchema.safeParse({ repoUrl: 'https://gitlab.com/owner/repo' });
    expect(r.success).toBe(false);
  });

  it('rejects a URL missing the repo segment', () => {
    const r = SubmitRequestSchema.safeParse({ repoUrl: 'https://github.com/owner' });
    expect(r.success).toBe(false);
  });
});
