/**
 * Query and Response Type Definitions
 * Covers all API request/response shapes for the system
 */

import type { AgentType, ContextEntry, SafetyFlag } from './agents.js';
import type { RoleId } from './roles.js';

// ─── Incoming Query Types ─────────────────────────────────────────────────────

/** Query input modality */
export type QueryModality = 'text' | 'voice' | 'image';

/** Query categories for routing */
export type QueryCategory =
  | 'product_info'
  | 'inventory_check'
  | 'safety_guidance'
  | 'policy_lookup'
  | 'diy_project'
  | 'training'
  | 'analytics'
  | 'general'
  | 'unknown';

/** Incoming user query payload */
export interface UserQuery {
  id: string;
  sessionId: string;
  userId: string;
  storeId: string;
  text: string;
  modality: QueryModality;
  category?: QueryCategory;
  /** Optional SKU/product context */
  productId?: string;
  /** Store-specific context (department, aisle, etc.) */
  storeContext?: StoreContext;
  /** Client timestamp */
  clientTimestamp: string;
}

/** Store-specific context attached to a query */
export interface StoreContext {
  departmentId?: string;
  departmentName?: string;
  aisleNumber?: string;
  bayNumber?: string;
  regionId?: string;
  /** Weather-driven context (seasonal inventory planning) */
  weatherContext?: WeatherContext;
  /** Region-specific context */
  regionContext?: RegionContext;
  /** Trend-driven context */
  trendContext?: TrendContext;
}

/** Weather context for seasonal query enhancement */
export interface WeatherContext {
  condition: 'sunny' | 'rainy' | 'snowy' | 'stormy' | 'windy' | 'hot' | 'cold';
  temperatureFahrenheit?: number;
  season: 'spring' | 'summer' | 'fall' | 'winter';
  forecastHighlights?: string[];
}

/** Region context for localized responses */
export interface RegionContext {
  regionId: string;
  regionName: string;
  state: string;
  country: string;
  locale: string;
  topCategories?: string[];
}

/** Trend context for demand-driven suggestions */
export interface TrendContext {
  trendingCategories?: string[];
  seasonalDemand?: string[];
  promotionalEvents?: string[];
}

// ─── Agent Response Types ──────────────────────────────────────────────────────

/** Confidence tier for response quality */
export type ConfidenceTier = 'high' | 'medium' | 'low' | 'uncertain';

/** Final API response returned to client */
export interface AgentResponse {
  queryId: string;
  sessionId: string;
  /** Which agent handled the response */
  handledBy: AgentType;
  /** Main answer text */
  answer: string;
  /** Confidence level */
  confidence: ConfidenceTier;
  confidenceScore: number;
  /** Supporting context from RAG */
  sources: ResponseSource[];
  /** Follow-up suggestions */
  suggestions?: string[];
  /** Was human validation involved */
  humanValidated: boolean;
  /** Safety flags if any */
  safetyFlags: SafetyFlag[];
  /** Response metadata */
  metadata: ResponseMetadata;
  /** Whether the response was filtered by role */
  roleFiltered: boolean;
  /** Whether any content was redacted */
  contentRedacted: boolean;
}

/** Source document reference in response */
export interface ResponseSource {
  documentId: string;
  title: string;
  documentType: ContextEntry['documentType'];
  relevanceScore: number;
  excerpt?: string;
  url?: string;
}

/** Response metadata */
export interface ResponseMetadata {
  processingTimeMs: number;
  tokensUsed: number;
  ragChunksRetrieved: number;
  cacheHit: boolean;
  modelVersion: string;
  timestamp: string;
}

// ─── User / Session Types ────────────────────────────────────────────────────

/** Authenticated user context (derived from JWT) */
export interface UserContext {
  userId: string;
  email: string;
  displayName: string;
  roleId: RoleId;
  storeId: string;
  storeIds: string[]; // for regional/admin users
  departmentId?: string;
  regionId?: string;
  permissions: string[];
  sessionId: string;
  sessionExpiresAt: string;
  mfaVerified: boolean;
}

/** JWT token payload */
export interface JWTPayload {
  sub: string; // userId
  email: string;
  role: RoleId;
  storeId: string;
  storeIds: string[];
  departmentId?: string;
  regionId?: string;
  sessionId: string;
  mfaVerified: boolean;
  iat: number;
  exp: number;
  jti: string; // token ID for revocation
}

/** Authentication tokens */
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}

// ─── API Error Types ─────────────────────────────────────────────────────────

/** Standard API error codes */
export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_TOKEN_EXPIRED'
  | 'AUTH_MFA_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'STORE_ACCESS_DENIED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'VALIDATION_ERROR'
  | 'QUERY_PROCESSING_ERROR'
  | 'SAFETY_ESCALATION_REQUIRED'
  | 'PII_DETECTED'
  | 'AGENT_UNAVAILABLE'
  | 'TIMEOUT'
  | 'INTERNAL_ERROR';

/** Standard API error response */
export interface APIError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  requestId?: string;
  timestamp: string;
}

// ─── PII Types ───────────────────────────────────────────────────────────────

/** PII entity types detectable in text */
export type PIIType =
  | 'NAME'
  | 'EMAIL'
  | 'PHONE'
  | 'SSN'
  | 'CREDIT_CARD'
  | 'ADDRESS'
  | 'DATE_OF_BIRTH'
  | 'EMPLOYEE_ID'
  | 'IP_ADDRESS'
  | 'DEVICE_ID';

/** PII detection result */
export interface PIIDetectionResult {
  detected: boolean;
  entities: PIIEntity[];
  redactedText?: string;
  detectionTimeMs: number;
}

/** Detected PII entity */
export interface PIIEntity {
  type: PIIType;
  value: string;
  startIndex: number;
  endIndex: number;
  confidence: number;
}
