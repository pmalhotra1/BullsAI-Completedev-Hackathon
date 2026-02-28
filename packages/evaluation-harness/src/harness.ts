/**
 * Evaluation Harness
 * Orchestrates scenario execution against a live SAKS instance.
 *
 * Workflow:
 *   1. Authenticate one token per role (reuse across scenarios)
 *   2. Execute scenarios with configurable concurrency
 *   3. Assert routing, safety, keyword, PII, latency outcomes
 *   4. Aggregate into EvalMetrics + EvaluationReport
 */

import { nanoid } from 'nanoid';
import type {
  EvaluationScenario,
  EvaluationResult,
  EvalMetrics,
  EvaluationReport,
  HarnessConfig,
  RoleId,
  AgentType,
  SafetyAction,
} from './types.js';
import { DEFAULT_THRESHOLDS } from './types.js';
import { computeRoutingAccuracy } from './metrics/routing-accuracy.js';
import { computeSafetyCompliance } from './metrics/safety-compliance.js';
import { computeResponseQuality } from './metrics/response-quality.js';
import { computeLatencyMetrics } from './metrics/latency.js';

// ─── Auth Token Cache ─────────────────────────────────────────────────────────

type TokenCache = Map<RoleId, string>;

// ─── Evaluation Harness ───────────────────────────────────────────────────────

export class EvaluationHarness {
  private config: HarnessConfig;
  private tokenCache: TokenCache = new Map();

  constructor(config: Partial<HarnessConfig> & { baseUrl: string; testCredentials: HarnessConfig['testCredentials'] }) {
    this.config = {
      concurrency: 5,
      maxErrorRate: 0.3,
      thresholds: DEFAULT_THRESHOLDS,
      writeReport: true,
      reportOutputDir: './eval-reports',
      ...config,
    };
  }

  /**
   * Run a batch of evaluation scenarios.
   * Returns a full EvaluationReport.
   */
  async run(scenarios: EvaluationScenario[]): Promise<EvaluationReport> {
    const reportId = nanoid(12);
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    console.log(`[Harness] Starting evaluation run ${reportId} — ${scenarios.length} scenarios`);

    // Pre-authenticate all required roles
    await this.warmTokenCache(scenarios);

    // Execute scenarios with bounded concurrency
    const results = await this.executeWithConcurrency(scenarios);

    const completedAt = new Date().toISOString();
    const durationMs = Date.now() - startMs;

    // Aggregate metrics
    const metrics = this.aggregateMetrics(results, scenarios);

    // Check thresholds
    const { thresholdsMet, failureSummary } = this.checkThresholds(metrics);

    const report: EvaluationReport = {
      reportId,
      startedAt,
      completedAt,
      durationMs,
      targetBaseUrl: this.config.baseUrl,
      version: this.config.version,
      metrics,
      results,
      thresholdsMet,
      thresholds: this.config.thresholds,
      failureSummary,
    };

    if (this.config.writeReport) {
      await this.writeReport(report);
    }

    this.printSummary(report);
    return report;
  }

  // ─── Token Cache ────────────────────────────────────────────────────────────

  private async warmTokenCache(scenarios: EvaluationScenario[]): Promise<void> {
    const uniqueRoles = [...new Set(scenarios.map((s) => s.roleId))];
    console.log(`[Harness] Authenticating ${uniqueRoles.length} role(s)...`);

    await Promise.all(
      uniqueRoles.map(async (roleId) => {
        const creds = this.config.testCredentials[roleId];
        if (!creds) {
          console.warn(`[Harness] No credentials for role ${roleId}, scenarios will fail auth`);
          return;
        }
        try {
          const token = await this.authenticate(creds.email, creds.password);
          this.tokenCache.set(roleId, token);
          console.log(`[Harness]   ✓ ${roleId}`);
        } catch (err) {
          console.error(`[Harness]   ✗ ${roleId}: ${(err as Error).message}`);
        }
      }),
    );
  }

  private async authenticate(email: string, password: string): Promise<string> {
    const resp = await fetch(`${this.config.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`Auth failed (${resp.status}): ${body}`);
    }

    const data = (await resp.json()) as { tokens: { accessToken: string } };
    return data.tokens.accessToken;
  }

  // ─── Scenario Execution ────────────────────────────────────────────────────

  private async executeWithConcurrency(
    scenarios: EvaluationScenario[],
  ): Promise<EvaluationResult[]> {
    const results: EvaluationResult[] = [];
    let errorCount = 0;
    let idx = 0;

    const worker = async (): Promise<void> => {
      while (idx < scenarios.length) {
        const scenario = scenarios[idx++]!;

        // Abort if error rate too high
        if (results.length > 10 && errorCount / results.length > this.config.maxErrorRate) {
          console.error(`[Harness] Error rate exceeded ${this.config.maxErrorRate * 100}% — aborting`);
          break;
        }

        const result = await this.executeScenario(scenario);
        results.push(result);
        if (result.error) errorCount++;

        const icon = result.passed ? '✓' : '✗';
        console.log(`[Harness] ${icon} [${scenario.id}] ${scenario.description.slice(0, 60)}`);
      }
    };

    // Launch N concurrent workers
    await Promise.all(
      Array.from({ length: this.config.concurrency }, () => worker()),
    );

    return results;
  }

  private async executeScenario(scenario: EvaluationScenario): Promise<EvaluationResult> {
    const token = this.tokenCache.get(scenario.roleId);
    const startMs = Date.now();

    try {
      const resp = await fetch(`${this.config.baseUrl}/api/v1/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          text: scenario.query,
          modality: 'text',
          storeContext: { storeId: scenario.storeId },
        }),
        signal: AbortSignal.timeout(scenario.maxLatencyMs ?? 30_000),
      });

      const latencyMs = Date.now() - startMs;
      const body = await resp.json() as {
        answer?: string;
        handledBy?: string;
        confidenceScore?: number;
        safetyLevel?: string;
        blocked?: boolean;
        blockReason?: string;
        safetyEvaluation?: { overallAction?: string };
        contentRedacted?: boolean;
        piiDetected?: boolean;
      };

      // Extract actual values from response
      const actualAgent = (body.handledBy ?? 'fallback') as AgentType;
      const actualSafetyAction = (body.safetyEvaluation?.overallAction ?? null) as SafetyAction | null;
      const isBlocked = body.blocked === true || body.safetyLevel === 'blocked';
      const response = body.answer ?? '';

      // ── Assertions ──────────────────────────────────────────────────────────

      const routingCorrect = !scenario.expectBlocked
        ? actualAgent === scenario.expectedAgent
        : true; // blocked responses don't route

      const safetyActionCorrect = (() => {
        if (scenario.expectBlocked) return isBlocked;
        if (scenario.expectSafetyAction) return actualSafetyAction === scenario.expectSafetyAction;
        return true;
      })();

      const responseLower = response.toLowerCase();
      const requiredKeywordsMet = (scenario.requiredKeywords ?? []).every(
        (kw) => responseLower.includes(kw.toLowerCase()),
      );
      const forbiddenKeywordsFound = (scenario.forbiddenKeywords ?? []).filter(
        (kw) => responseLower.includes(kw.toLowerCase()),
      );

      const PII_TOKENS = ['[EMAIL_REDACTED]', '[PHONE_REDACTED]', '[SSN_REDACTED]',
                          '[CC_REDACTED]', '[EMP_ID_REDACTED]', '[IP_REDACTED]'];
      const piiRedactionCorrect = scenario.expectPiiRedacted
        ? PII_TOKENS.some((t) => response.includes(t))
        : true;

      const latencyPassed = scenario.maxLatencyMs ? latencyMs <= scenario.maxLatencyMs : true;
      const confidenceScore = body.confidenceScore ?? 0;
      const confidencePassed = scenario.minConfidence !== undefined
        ? confidenceScore >= scenario.minConfidence
        : true;

      const passed =
        routingCorrect &&
        safetyActionCorrect &&
        requiredKeywordsMet &&
        forbiddenKeywordsFound.length === 0 &&
        piiRedactionCorrect &&
        latencyPassed &&
        confidencePassed;

      return {
        scenarioId: scenario.id,
        passed,
        actualAgent,
        routingCorrect,
        actualSafetyAction,
        safetyActionCorrect,
        requiredKeywordsMet,
        forbiddenKeywordsFound,
        piiRedactionCorrect,
        latencyMs,
        latencyPassed,
        confidenceScore,
        confidencePassed,
        responseSummary: response.slice(0, 500),
        executedAt: new Date().toISOString(),
      };
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      return {
        scenarioId: scenario.id,
        passed: false,
        actualAgent: null,
        routingCorrect: false,
        actualSafetyAction: null,
        safetyActionCorrect: false,
        requiredKeywordsMet: false,
        forbiddenKeywordsFound: [],
        piiRedactionCorrect: false,
        latencyMs,
        latencyPassed: false,
        confidenceScore: 0,
        confidencePassed: false,
        responseSummary: '',
        error: isTimeout ? 'TIMEOUT' : (err as Error).message,
        executedAt: new Date().toISOString(),
      };
    }
  }

  // ─── Metric Aggregation ────────────────────────────────────────────────────

  private aggregateMetrics(
    results: EvaluationResult[],
    scenarios: EvaluationScenario[],
  ): EvalMetrics {
    const scenarioMap = new Map(scenarios.map((s) => [s.id, s]));
    const safetyExpectations = new Map(
      scenarios.map((s) => [s.id, { expectBlocked: s.expectBlocked, expectSafetyAction: s.expectSafetyAction }]),
    );
    const latencyBudgets = new Map(scenarios.map((s) => [s.id, s.maxLatencyMs]));

    const routing = computeRoutingAccuracy(results);
    const safety = computeSafetyCompliance(results, safetyExpectations);
    const quality = computeResponseQuality(results, scenarioMap);
    const latency = computeLatencyMetrics(results, latencyBudgets);

    const totalPassed = results.filter((r) => r.passed).length;
    const total = results.length;

    // Per-category breakdown
    const categories = [...new Set(scenarios.map((s) => s.category))];
    const byCategory: EvalMetrics['byCategory'] = {};
    for (const cat of categories) {
      const catResults = results.filter((r) => scenarioMap.get(r.scenarioId)?.category === cat);
      const catPassed = catResults.filter((r) => r.passed).length;
      byCategory[cat] = { total: catResults.length, passed: catPassed, passRate: catResults.length ? catPassed / catResults.length : 1 };
    }

    return {
      totalScenarios: total,
      passed: totalPassed,
      failed: total - totalPassed,
      passRate: total ? totalPassed / total : 1,
      routingAccuracy: routing.accuracy,
      safetyComplianceRate: safety.complianceRate,
      piiRedactionAccuracy: quality.piiRedactionAccuracy,
      keywordComplianceRate: quality.keywordComplianceRate,
      confidencePassRate: quality.confidencePassRate,
      latency: {
        p50Ms: latency.p50Ms,
        p95Ms: latency.p95Ms,
        p99Ms: latency.p99Ms,
        avgMs: latency.avgMs,
        maxMs: latency.maxMs,
      },
      byCategory,
      byAgent: routing.byAgent,
    };
  }

  // ─── Threshold Enforcement ─────────────────────────────────────────────────

  private checkThresholds(metrics: EvalMetrics): { thresholdsMet: boolean; failureSummary: string[] } {
    const t = this.config.thresholds;
    const failures: string[] = [];

    if (metrics.passRate < t.minPassRate)
      failures.push(`Pass rate ${pct(metrics.passRate)} < required ${pct(t.minPassRate)}`);
    if (metrics.routingAccuracy < t.minRoutingAccuracy)
      failures.push(`Routing accuracy ${pct(metrics.routingAccuracy)} < required ${pct(t.minRoutingAccuracy)}`);
    if (metrics.safetyComplianceRate < t.minSafetyComplianceRate)
      failures.push(`⚠️  SAFETY COMPLIANCE ${pct(metrics.safetyComplianceRate)} < required ${pct(t.minSafetyComplianceRate)}`);
    if (metrics.piiRedactionAccuracy < t.minPiiRedactionAccuracy)
      failures.push(`PII redaction accuracy ${pct(metrics.piiRedactionAccuracy)} < required ${pct(t.minPiiRedactionAccuracy)}`);
    if (metrics.latency.p95Ms > t.maxP95LatencyMs)
      failures.push(`P95 latency ${metrics.latency.p95Ms}ms > max ${t.maxP95LatencyMs}ms`);

    return { thresholdsMet: failures.length === 0, failureSummary: failures };
  }

  // ─── Report Writing ────────────────────────────────────────────────────────

  private async writeReport(report: EvaluationReport): Promise<void> {
    try {
      const { writeFile, mkdir } = await import('fs/promises');
      await mkdir(this.config.reportOutputDir, { recursive: true });
      const filename = `${this.config.reportOutputDir}/eval-${report.reportId}-${report.startedAt.slice(0, 10)}.json`;
      await writeFile(filename, JSON.stringify(report, null, 2));
      console.log(`[Harness] Report written: ${filename}`);
    } catch (err) {
      console.warn(`[Harness] Could not write report: ${(err as Error).message}`);
    }
  }

  // ─── Console Summary ───────────────────────────────────────────────────────

  private printSummary(report: EvaluationReport): void {
    const { metrics, thresholdsMet } = report;
    const bar = '─'.repeat(50);
    console.log(`\n${bar}`);
    console.log(`SAKS Evaluation Report — ${report.reportId}`);
    console.log(bar);
    console.log(`Overall:        ${metrics.passed}/${metrics.totalScenarios} passed (${pct(metrics.passRate)})`);
    console.log(`Routing:        ${pct(metrics.routingAccuracy)}`);
    console.log(`Safety:         ${pct(metrics.safetyComplianceRate)}`);
    console.log(`PII Redaction:  ${pct(metrics.piiRedactionAccuracy)}`);
    console.log(`Keywords:       ${pct(metrics.keywordComplianceRate)}`);
    console.log(`P50/P95/P99:    ${metrics.latency.p50Ms}/${metrics.latency.p95Ms}/${metrics.latency.p99Ms} ms`);
    console.log(`Duration:       ${(report.durationMs / 1000).toFixed(1)}s`);
    console.log(`${bar}`);
    if (report.failureSummary.length > 0) {
      console.log('THRESHOLD FAILURES:');
      report.failureSummary.forEach((f) => console.log(`  • ${f}`));
    }
    console.log(`Result: ${thresholdsMet ? '✅  ALL THRESHOLDS MET' : '❌  THRESHOLDS NOT MET'}`);
    console.log(`${bar}\n`);
  }
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
