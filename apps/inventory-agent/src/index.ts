/**
 * Inventory Agent Service
 * Real-time inventory queries via external Inventory API.
 * Circuit breaker pattern for API resilience.
 * Port: 4002
 */

import 'dotenv/config';
import Fastify from 'fastify';
import { z } from 'zod';

// ─── Types ────────────────────────────────────────────────────────────────────

interface InventoryItem {
  sku: string;
  name: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
  aisle: string;
  bay: string;
  bin: string;
  storeId: string;
  lastUpdated: string;
}

interface InventoryResponse {
  items: InventoryItem[];
  storeId: string;
  timestamp: string;
}

// ─── Circuit Breaker ──────────────────────────────────────────────────────────

class CircuitBreaker {
  private failures = 0;
  private lastFailureTime = 0;
  private isOpen = false;

  constructor(
    private readonly threshold = 5,
    private readonly resetTimeMs = 30_000,
  ) {}

  call<T>(fn: () => Promise<T>): Promise<T> {
    // Check if circuit should be reset
    if (this.isOpen && Date.now() - this.lastFailureTime > this.resetTimeMs) {
      this.isOpen = false;
      this.failures = 0;
    }

    if (this.isOpen) {
      return Promise.reject(new Error('Circuit breaker is open — inventory API unavailable'));
    }

    return fn().then(
      (result) => {
        this.failures = 0;
        return result;
      },
      (err) => {
        this.failures++;
        this.lastFailureTime = Date.now();
        if (this.failures >= this.threshold) {
          this.isOpen = true;
          console.error('[CircuitBreaker] Circuit opened after', this.failures, 'failures');
        }
        throw err as Error;
      },
    );
  }
}

// ─── Inventory API Client ─────────────────────────────────────────────────────

const circuitBreaker = new CircuitBreaker(5, 30_000);

async function fetchInventory(
  storeId: string,
  query: string,
  sku?: string,
): Promise<InventoryResponse> {
  const apiUrl = process.env['INVENTORY_API_URL'] ?? 'https://inventory-api.internal/v1';
  const apiKey = process.env['INVENTORY_API_KEY'] ?? '';
  const timeout = parseInt(process.env['INVENTORY_API_TIMEOUT_MS'] ?? '5000');

  return circuitBreaker.call(async () => {
    const params = new URLSearchParams({
      storeId,
      ...(sku ? { sku } : { search: query }),
      limit: '10',
    });

    const response = await fetch(`${apiUrl}/inventory?${params.toString()}`, {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(timeout),
    });

    if (!response.ok) {
      throw new Error(`Inventory API returned ${response.status}: ${response.statusText}`);
    }

    return response.json() as Promise<InventoryResponse>;
  });
}

// ─── Request Schema ────────────────────────────────────────────────────────────

const ProcessRequestSchema = z.object({
  query: z.string().min(1).max(2000),
  userId: z.string(),
  roleId: z.string(),
  storeId: z.string(),
  sessionId: z.string(),
  permissions: z.array(z.string()),
  sku: z.string().optional(),
});

type ProcessRequest = z.infer<typeof ProcessRequestSchema>;

// ─── Bootstrap ────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env['INVENTORY_AGENT_PORT'] ?? '4002');
const HOST = process.env['APP_HOST'] ?? '0.0.0.0';

async function bootstrap(): Promise<void> {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
      file: `${process.env['LOG_DIR'] ?? './logs'}/inventory-agent.log`,
    },
  });

  app.get('/health', async (_req, reply) => {
    return reply.code(200).send({
      status: 'healthy',
      service: 'inventory-agent',
      circuitOpen: false,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /process
   * Queries real-time inventory API and formats response for associates
   */
  app.post<{ Body: ProcessRequest }>(
    '/process',
    {},
    async (request, reply) => {
      const parseResult = ProcessRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR' });
      }

      const { query, storeId, roleId, permissions, sku } = parseResult.data;

      // Only associates+ can check inventory
      if (!permissions.includes('inventory:read')) {
        return reply.code(200).send({
          answer: 'You do not have permission to access inventory information.',
          confidence: 1.0,
          sources: [],
        });
      }

      try {
        const inventoryData = await fetchInventory(storeId, query, sku);

        if (inventoryData.items.length === 0) {
          return reply.code(200).send({
            answer: `No inventory found for "${query}" at this store. Please check the handheld scanner or contact your department manager.`,
            confidence: 1.0,
            sources: [],
          });
        }

        // Format response based on role
        const canSeeCosts = permissions.includes('inventory:costs');
        const items = inventoryData.items.slice(0, 5);

        const formattedItems = items.map((item) => {
          const lines = [
            `**${item.name}** (SKU: ${item.sku})`,
            `• Available: ${item.quantityAvailable} units`,
            `• Location: Aisle ${item.aisle}, Bay ${item.bay}${item.bin ? `, Bin ${item.bin}` : ''}`,
            `• Last updated: ${new Date(item.lastUpdated).toLocaleTimeString()}`,
          ];
          return lines.join('\n');
        });

        const answer = [
          `Found ${inventoryData.items.length} item(s) for "${query}":`,
          '',
          ...formattedItems,
        ].join('\n');

        return reply.code(200).send({
          answer,
          confidence: 0.95,
          sources: [],
          metadata: {
            itemCount: inventoryData.items.length,
            storeId: inventoryData.storeId,
            timestamp: inventoryData.timestamp,
          },
        });
      } catch (err: unknown) {
        const isCircuitOpen = err instanceof Error && err.message.includes('Circuit breaker');
        app.log.error({ err }, 'Inventory API error');

        return reply.code(200).send({
          answer: isCircuitOpen
            ? 'Inventory system is temporarily unavailable. Please use the handheld scanner or check the POS system.'
            : 'Unable to retrieve inventory data at this time. Please try again or use the handheld scanner.',
          confidence: 0,
          sources: [],
        });
      }
    },
  );

  await app.listen({ port: PORT, host: HOST });
  app.log.info(`Inventory Agent running on ${HOST}:${PORT}`);

  process.on('SIGTERM', () => { void app.close(); process.exit(0); });
  process.on('SIGINT', () => { void app.close(); process.exit(0); });
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start inventory agent:', err);
  process.exit(1);
});
