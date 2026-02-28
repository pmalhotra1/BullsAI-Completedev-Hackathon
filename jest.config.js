/**
 * Root Jest configuration — Store Associate Knowledge System
 * Orchestrates test runs across all TypeScript packages.
 * Run via: pnpm test  (delegates to each package's own jest.config.js)
 *
 * For monorepo-wide coverage:  jest --projects packages/*/jest.config.js
 */

/** @type {import('jest').Config} */
module.exports = {
  // Each package has its own config; this root config discovers them
  projects: [
    '<rootDir>/packages/rbac-engine/jest.config.js',
    '<rootDir>/packages/safety-guardrails/jest.config.js',
    '<rootDir>/packages/rag-pipeline/jest.config.js',
  ],
  // Coverage settings for the full monorepo report
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  collectCoverageFrom: [
    'packages/*/src/**/*.ts',
    '!packages/*/src/**/*.d.ts',
    '!packages/*/src/**/index.ts',
  ],
};
