/**
 * Vitest global test setup
 * - Imports @testing-library/jest-dom matchers
 * - Clears all mocks and sessionStorage between tests
 */

import '@testing-library/jest-dom';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
});
