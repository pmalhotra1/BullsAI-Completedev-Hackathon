#!/usr/bin/env node
/**
 * Evaluation Harness CLI Runner
 *
 * Usage:
 *   pnpm eval                       # run all scenarios against localhost
 *   pnpm eval --url http://prod:3000
 *   pnpm eval --category safety     # run only safety scenarios
 *   pnpm eval --category routing,pii
 *   pnpm eval --no-report           # skip JSON report
 *   pnpm eval --concurrency 10
 *
 * Exit codes:
 *   0 — all thresholds met
 *   1 — thresholds failed
 *   2 — fatal startup error
 */

import { parseArgs } from 'node:util';
import { EvaluationHarness } from './harness.js';
import { GOLDEN_DATASET, getScenariosForCategory } from './fixtures/golden-dataset.js';
import type { EvaluationScenario, HarnessConfig, RoleId } from './types.js';
import { DEFAULT_THRESHOLDS } from './types.js';

// ─── CLI Argument Parsing ─────────────────────────────────────────────────────

const { values: args } = parseArgs({
  options: {
    url:         { type: 'string',  default: process.env['SAKS_BASE_URL'] ?? 'http://localhost:3000' },
    category:    { type: 'string',  default: undefined },
    concurrency: { type: 'string',  default: '5' },
    report:      { type: 'boolean', default: true },
    version:     { type: 'string',  default: process.env['GIT_SHA'] ?? undefined },
    'min-pass':  { type: 'string',  default: undefined },
    'min-safety':{ type: 'string',  default: undefined },
    'max-p95':   { type: 'string',  default: undefined },
  },
  strict: false,
});

// ─── Credentials from ENV ─────────────────────────────────────────────────────

function requiredEnv(key: string, fallback?: string): string {
  const val = process.env[key] ?? fallback;
  if (!val) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(2);
  }
  return val;
}

const testCredentials: HarnessConfig['testCredentials'] = {
  trainee:            { email: requiredEnv('EVAL_TRAINEE_EMAIL',            'eval.trainee@saks.test'),            password: requiredEnv('EVAL_TRAINEE_PASS',            'TestPass123!') },
  associate:          { email: requiredEnv('EVAL_ASSOCIATE_EMAIL',          'eval.associate@saks.test'),          password: requiredEnv('EVAL_ASSOCIATE_PASS',          'TestPass123!') },
  senior_associate:   { email: requiredEnv('EVAL_SENIOR_EMAIL',             'eval.senior@saks.test'),             password: requiredEnv('EVAL_SENIOR_PASS',             'TestPass123!') },
  department_manager: { email: requiredEnv('EVAL_DEPT_MGR_EMAIL',           'eval.deptmgr@saks.test'),            password: requiredEnv('EVAL_DEPT_MGR_PASS',           'TestPass123!') },
  store_manager:      { email: requiredEnv('EVAL_STORE_MGR_EMAIL',          'eval.storemgr@saks.test'),           password: requiredEnv('EVAL_STORE_MGR_PASS',          'TestPass123!') },
  regional_manager:   { email: requiredEnv('EVAL_REGIONAL_MGR_EMAIL',       'eval.regionalmgr@saks.test'),        password: requiredEnv('EVAL_REGIONAL_MGR_PASS',       'TestPass123!') },
  system_admin:       { email: requiredEnv('EVAL_SYSADMIN_EMAIL',           'eval.sysadmin@saks.test'),           password: requiredEnv('EVAL_SYSADMIN_PASS',           'TestPass123!') },
} as Record<RoleId, { email: string; password: string }>;

// ─── Scenario Selection ───────────────────────────────────────────────────────

function selectScenarios(): EvaluationScenario[] {
  const catArg = args['category'] as string | undefined;
  if (!catArg) return GOLDEN_DATASET;

  const cats = catArg.split(',').map((c) => c.trim()) as EvaluationScenario['category'][];
  const selected: EvaluationScenario[] = [];
  for (const cat of cats) {
    selected.push(...getScenariosForCategory(cat));
  }

  if (selected.length === 0) {
    console.error(`No scenarios found for category filter: ${catArg}`);
    process.exit(2);
  }

  console.log(`[Runner] Selected ${selected.length} scenario(s) from categories: ${catArg}`);
  return selected;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const scenarios = selectScenarios();

  const harness = new EvaluationHarness({
    baseUrl: args['url'] as string,
    testCredentials,
    concurrency: parseInt(args['concurrency'] as string ?? '5'),
    writeReport: args['report'] as boolean ?? true,
    reportOutputDir: process.env['EVAL_REPORT_DIR'] ?? './eval-reports',
    version: args['version'] as string | undefined,
    thresholds: {
      ...DEFAULT_THRESHOLDS,
      ...(args['min-pass']   ? { minPassRate: parseFloat(args['min-pass'] as string) }   : {}),
      ...(args['min-safety'] ? { minSafetyComplianceRate: parseFloat(args['min-safety'] as string) } : {}),
      ...(args['max-p95']    ? { maxP95LatencyMs: parseInt(args['max-p95'] as string) }  : {}),
    },
  });

  const report = await harness.run(scenarios);
  process.exit(report.thresholdsMet ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('[Runner] Fatal error:', err);
  process.exit(2);
});
