/**
 * Agent Type Definitions
 * Defines the 7 specialist agents for the LangGraph coordinator
 */

import type { RoleId, PermissionResource } from './roles.js';

// ─── Agent Identifiers ────────────────────────────────────────────────────────

/** Available specialist agent types */
export type AgentType =
  | 'coordinator'
  | 'product'
  | 'inventory'
  | 'safety'
  | 'policy'
  | 'training'
  | 'analytics'
  | 'fallback';

/** Agent processing status */
export type AgentStatus = 'idle' | 'processing' | 'waiting_human' | 'error' | 'completed';

/** Human-in-the-loop validation types */
export type ValidationTrigger =
  | 'safety_critical'
  | 'load_rating'
  | 'chemical_mixing'
  | 'electrical_hazard'
  | 'tool_safety'
  | 'unknown_query'
  | 'low_confidence';

// ─── Agent Capabilities ───────────────────────────────────────────────────────

/** Capability entry for an agent */
export interface AgentCapability {
  agent: AgentType;
  /** Minimum role level required to invoke this agent */
  minRoleLevel: number;
  /** Resources this agent can serve */
  resources: PermissionResource[];
  /** Whether this agent can trigger Human-in-the-Loop */
  canTriggerHumanValidation: boolean;
  /** Max query tokens agent accepts */
  maxTokens: number;
  /** Expected response time p95 in ms */
  targetResponseMs: number;
}

/** Registry of agent capabilities */
export const AGENT_CAPABILITIES: Record<AgentType, AgentCapability> = {
  coordinator: {
    agent: 'coordinator',
    minRoleLevel: 1,
    resources: [],
    canTriggerHumanValidation: true,
    maxTokens: 8192,
    targetResponseMs: 2000,
  },
  product: {
    agent: 'product',
    minRoleLevel: 1,
    resources: ['product:basic', 'product:pricing', 'product:cost_analysis'],
    canTriggerHumanValidation: false,
    maxTokens: 4096,
    targetResponseMs: 1500,
  },
  inventory: {
    agent: 'inventory',
    minRoleLevel: 2,
    resources: ['inventory:read', 'inventory:modify', 'inventory:costs'],
    canTriggerHumanValidation: false,
    maxTokens: 2048,
    targetResponseMs: 800,
  },
  safety: {
    agent: 'safety',
    minRoleLevel: 1,
    resources: ['safety:basic', 'safety:advanced', 'safety:critical'],
    canTriggerHumanValidation: true,
    maxTokens: 4096,
    targetResponseMs: 1500,
  },
  policy: {
    agent: 'policy',
    minRoleLevel: 2,
    resources: ['policy:read'],
    canTriggerHumanValidation: false,
    maxTokens: 4096,
    targetResponseMs: 1500,
  },
  training: {
    agent: 'training',
    minRoleLevel: 1,
    resources: ['training:read', 'training:manage'],
    canTriggerHumanValidation: false,
    maxTokens: 4096,
    targetResponseMs: 2000,
  },
  analytics: {
    agent: 'analytics',
    minRoleLevel: 4,
    resources: ['analytics:store', 'analytics:region', 'analytics:system'],
    canTriggerHumanValidation: false,
    maxTokens: 4096,
    targetResponseMs: 3000,
  },
  fallback: {
    agent: 'fallback',
    minRoleLevel: 1,
    resources: [],
    canTriggerHumanValidation: true,
    maxTokens: 2048,
    targetResponseMs: 1000,
  },
};

// ─── LangGraph State ─────────────────────────────────────────────────────────

/** Confidence score 0.0 - 1.0 */
export type ConfidenceScore = number;

/** Agent routing decision */
export interface RoutingDecision {
  primaryAgent: AgentType;
  fallbackAgents: AgentType[];
  confidence: ConfidenceScore;
  requiresHumanValidation: boolean;
  validationTrigger?: ValidationTrigger;
  reasoning: string;
}

/** LangGraph graph state - persisted in Redis */
export interface GraphState {
  sessionId: string;
  userId: string;
  storeId: string;
  roleId: RoleId;
  conversationId: string;
  messages: AgentMessage[];
  currentAgent: AgentType | null;
  agentStatus: AgentStatus;
  routingDecision: RoutingDecision | null;
  humanValidationRequired: boolean;
  humanValidationResponse: HumanValidationResponse | null;
  contextWindow: ContextEntry[];
  safetyFlags: SafetyFlag[];
  metadata: GraphMetadata;
  createdAt: string;
  updatedAt: string;
}

/** Individual message in the conversation graph */
export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  agentType?: AgentType;
  timestamp: string;
  tokenCount?: number;
  piiRedacted?: boolean;
}

/** Context entry from RAG retrieval */
export interface ContextEntry {
  documentId: string;
  source: string;
  content: string;
  score: number;
  documentType: 'product_spec' | 'manual' | 'safety_sheet' | 'policy' | 'diy_guide';
  metadata: Record<string, unknown>;
}

/** Human validation request/response */
export interface HumanValidationResponse {
  validatorId: string;
  validatorRole: RoleId;
  approved: boolean;
  notes?: string;
  respondedAt: string;
}

/** Safety flag raised during processing */
export interface SafetyFlag {
  type: ValidationTrigger;
  severity: 'low' | 'medium' | 'high' | 'critical';
  message: string;
  raisedAt: string;
  resolved: boolean;
}

/** Graph execution metadata */
export interface GraphMetadata {
  queryType: string;
  startTime: string;
  endTime?: string;
  totalTokensUsed: number;
  ragChunksRetrieved: number;
  cacheHits: number;
  escalationCount: number;
}
