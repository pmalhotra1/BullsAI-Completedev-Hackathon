/**
 * LangGraph Coordinator - Main Graph Definition
 * Wires all agent nodes into the state graph with conditional routing.
 * Redis-backed state enables horizontal scaling and session persistence.
 */

import { StateGraph, MemorySaver } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import { nanoid } from 'nanoid';
import type { UserQuery, AgentResponse, RoleId } from '@saks/shared-types';
import { piiDetector } from '@saks/rbac-engine';

import {
  GraphStateAnnotation,
  loadStateFromRedis,
  saveStateToRedis,
  type GraphStateType,
} from './state/graph-state.js';
import { routerNode, routingEdge } from './agents/router.js';
import { humanValidationNode, humanValidationEdge } from './agents/human-validation.js';
import { fallbackAgentNode } from './agents/fallback-agent.js';
import {
  productAgentNode,
  inventoryAgentNode,
  safetyAgentNode,
  policyAgentNode,
  trainingAgentNode,
} from './agents/specialist-agents.js';

// ─── Build LangGraph ──────────────────────────────────────────────────────────

/**
 * Build the coordinator state graph.
 * Nodes: router → [human_validation|product|inventory|safety|policy|training|fallback] → END
 */
function buildCoordinatorGraph(): ReturnType<typeof StateGraph.prototype.compile> {
  const graph = new StateGraph(GraphStateAnnotation)
    // Nodes
    .addNode('router', routerNode)
    .addNode('human_validation', humanValidationNode)
    .addNode('product', productAgentNode)
    .addNode('inventory', inventoryAgentNode)
    .addNode('safety', safetyAgentNode)
    .addNode('policy', policyAgentNode)
    .addNode('training', trainingAgentNode)
    .addNode('fallback', fallbackAgentNode)

    // Entry point
    .addEdge('__start__', 'router')

    // Conditional routing from router
    .addConditionalEdges('router', routingEdge, {
      human_validation: 'human_validation',
      product: 'product',
      inventory: 'inventory',
      safety: 'safety',
      policy: 'policy',
      training: 'training',
      fallback: 'fallback',
    })

    // After human validation: either end (rejected) or continue to agent
    .addConditionalEdges('human_validation', humanValidationEdge, {
      product: 'product',
      inventory: 'inventory',
      safety: 'safety',
      policy: 'policy',
      training: 'training',
      fallback: 'fallback',
      __end__: '__end__',
    })

    // All specialist agents terminate after processing
    .addEdge('product', '__end__')
    .addEdge('inventory', '__end__')
    .addEdge('safety', '__end__')
    .addEdge('policy', '__end__')
    .addEdge('training', '__end__')
    .addEdge('fallback', '__end__');

  // Use MemorySaver for checkpointing (backed by Redis in production)
  const checkpointer = new MemorySaver();
  return graph.compile({ checkpointer, interruptBefore: [] });
}

// Singleton graph instance
let coordinatorGraph: ReturnType<typeof buildCoordinatorGraph> | null = null;

function getGraph(): ReturnType<typeof buildCoordinatorGraph> {
  if (!coordinatorGraph) {
    coordinatorGraph = buildCoordinatorGraph();
  }
  return coordinatorGraph;
}

// ─── Coordinator Process Function ─────────────────────────────────────────────

/**
 * Main entry point for processing a user query.
 * Loads existing session state from Redis, runs the graph, saves updated state.
 */
export async function processQuery(
  query: UserQuery,
  permissions: string[],
): Promise<AgentResponse> {
  const startTime = Date.now();
  const graph = getGraph();

  // Load or initialize session state
  const existingState = await loadStateFromRedis(query.sessionId);

  // PII: scrub query text before storing in graph state
  const safeQueryText = piiDetector.redact(query.text);

  // Build initial state
  const initialState: Partial<GraphStateType> = {
    sessionId: query.sessionId,
    userId: query.userId,
    storeId: query.storeId,
    roleId: query.category as RoleId ?? 'associate',
    conversationId: existingState?.conversationId ?? nanoid(16),
    permissions,
    messages: [
      new HumanMessage({ content: safeQueryText, id: query.id }),
    ],
    originalQuery: safeQueryText,
    currentAgent: null,
    agentStatus: 'processing',
    routingDecision: null,
    humanValidationRequired: false,
    humanValidationResponse: null,
    ragContext: [],
    safetyFlags: [],
    finalAnswer: null,
    confidenceScore: 0,
    metadata: {
      queryType: query.modality,
      startTime: new Date().toISOString(),
      totalTokensUsed: 0,
      ragChunksRetrieved: 0,
      cacheHits: 0,
      escalationCount: 0,
    },
  };

  // Thread config for LangGraph checkpointing
  const threadConfig = { configurable: { thread_id: query.sessionId } };

  try {
    // Run the graph
    const finalState = await graph.invoke(initialState, threadConfig) as GraphStateType;

    // Persist updated state to Redis
    await saveStateToRedis(finalState);

    const processingTimeMs = Date.now() - startTime;

    // Build API response
    const response: AgentResponse = {
      queryId: query.id,
      sessionId: query.sessionId,
      handledBy: finalState.currentAgent ?? 'fallback',
      answer: finalState.finalAnswer ?? 'Unable to process your request.',
      confidence: mapConfidence(finalState.confidenceScore),
      confidenceScore: finalState.confidenceScore,
      sources: finalState.ragContext.map((ctx) => ({
        documentId: ctx.documentId,
        title: ctx.source,
        documentType: ctx.documentType,
        relevanceScore: ctx.score,
        excerpt: ctx.content.slice(0, 200),
      })),
      suggestions: generateSuggestions(finalState),
      humanValidated: finalState.humanValidationResponse?.approved === true,
      safetyFlags: finalState.safetyFlags,
      metadata: {
        processingTimeMs,
        tokensUsed: finalState.metadata?.totalTokensUsed ?? 0,
        ragChunksRetrieved: finalState.ragContext.length,
        cacheHit: false,
        modelVersion: process.env['OPENAI_MODEL'] ?? 'gpt-4o',
        timestamp: new Date().toISOString(),
      },
      roleFiltered: true,
      contentRedacted: false,
    };

    return response;
  } catch (err: unknown) {
    console.error('[Coordinator] Graph execution failed:', err);
    return buildErrorResponse(query.id, query.sessionId, Date.now() - startTime);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function mapConfidence(score: number): AgentResponse['confidence'] {
  if (score >= 0.75) return 'high';
  if (score >= 0.5) return 'medium';
  if (score >= 0.25) return 'low';
  return 'uncertain';
}

function generateSuggestions(state: GraphStateType): string[] {
  if (state.confidenceScore < 0.5) {
    return [
      'Ask your department manager for confirmation',
      'Check the product label or SDS sheet',
      'Search the manufacturer\'s website',
    ];
  }
  return [];
}

function buildErrorResponse(
  queryId: string,
  sessionId: string,
  processingTimeMs: number,
): AgentResponse {
  return {
    queryId,
    sessionId,
    handledBy: 'fallback',
    answer: 'I encountered an issue processing your request. Please try again or contact your manager.',
    confidence: 'uncertain',
    confidenceScore: 0,
    sources: [],
    humanValidated: false,
    safetyFlags: [],
    metadata: {
      processingTimeMs,
      tokensUsed: 0,
      ragChunksRetrieved: 0,
      cacheHit: false,
      modelVersion: 'error',
      timestamp: new Date().toISOString(),
    },
    roleFiltered: false,
    contentRedacted: false,
  };
}
