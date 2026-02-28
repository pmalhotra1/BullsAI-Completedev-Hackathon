/**
 * LangGraph State Management
 * Defines the graph state schema and Redis persistence layer.
 * State is scoped per session (L1) and isolated per store/role.
 */

import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import type {
  AgentType,
  AgentStatus,
  RoutingDecision,
  HumanValidationResponse,
  ContextEntry,
  SafetyFlag,
  GraphMetadata,
  RoleId,
} from '@saks/shared-types';

import { createRedisClient } from '../config/redis.js';

// ─── LangGraph State Annotation ──────────────────────────────────────────────

/**
 * GraphState is the central state object passed through every node.
 * It accumulates messages, routing decisions, RAG context, and safety flags.
 */
export const GraphStateAnnotation = Annotation.Root({
  // Core identifiers
  sessionId: Annotation<string>({ reducer: (_prev, next) => next }),
  userId: Annotation<string>({ reducer: (_prev, next) => next }),
  storeId: Annotation<string>({ reducer: (_prev, next) => next }),
  roleId: Annotation<RoleId>({ reducer: (_prev, next) => next }),
  conversationId: Annotation<string>({ reducer: (_prev, next) => next }),
  permissions: Annotation<string[]>({ reducer: (_prev, next) => next }),

  // LangChain messages (auto-appended via messagesStateReducer)
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer }),

  // Agent execution state
  currentAgent: Annotation<AgentType | null>({ reducer: (_prev, next) => next }),
  agentStatus: Annotation<AgentStatus>({ reducer: (_prev, next) => next }),

  // Routing
  routingDecision: Annotation<RoutingDecision | null>({ reducer: (_prev, next) => next }),
  originalQuery: Annotation<string>({ reducer: (_prev, next) => next }),
  queryCategory: Annotation<string>({ reducer: (_prev, next) => next }),

  // Human-in-the-Loop
  humanValidationRequired: Annotation<boolean>({ reducer: (_prev, next) => next }),
  humanValidationResponse: Annotation<HumanValidationResponse | null>({
    reducer: (_prev, next) => next,
  }),

  // RAG context retrieved from vector store
  ragContext: Annotation<ContextEntry[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),

  // Safety
  safetyFlags: Annotation<SafetyFlag[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),

  // Final response (set by response synthesizer node)
  finalAnswer: Annotation<string | null>({ reducer: (_prev, next) => next }),
  confidenceScore: Annotation<number>({ reducer: (_prev, next) => next, default: () => 0 }),

  // Metadata
  metadata: Annotation<GraphMetadata>({ reducer: (_prev, next) => next }),
});

export type GraphStateType = typeof GraphStateAnnotation.State;

// ─── Redis State Persistence ──────────────────────────────────────────────────

const STATE_TTL_SECONDS = 8 * 3600; // 8 hours max (covers longest shift)

/**
 * Persist graph state to Redis for session continuity and horizontal scaling.
 * Key format: saks:graph:state:{sessionId}
 */
export async function saveStateToRedis(state: GraphStateType): Promise<void> {
  const redis = createRedisClient();
  const key = `graph:state:${state.sessionId}`;

  // Serialize messages (LangChain BaseMessage has toJSON)
  const serializable = {
    ...state,
    messages: state.messages.map((m) => ({
      type: m._getType(),
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
      id: m.id,
    })),
  };

  await redis.setex(key, STATE_TTL_SECONDS, JSON.stringify(serializable));
}

/**
 * Load graph state from Redis.
 * Returns null if session not found (new session).
 */
export async function loadStateFromRedis(
  sessionId: string,
): Promise<Partial<GraphStateType> | null> {
  const redis = createRedisClient();
  const key = `graph:state:${sessionId}`;
  const raw = await redis.get(key);

  if (!raw) return null;

  try {
    return JSON.parse(raw) as Partial<GraphStateType>;
  } catch {
    return null;
  }
}

/**
 * Clear graph state for a session (on logout or explicit reset).
 */
export async function clearStateFromRedis(sessionId: string): Promise<void> {
  const redis = createRedisClient();
  await redis.del(`graph:state:${sessionId}`);
}
