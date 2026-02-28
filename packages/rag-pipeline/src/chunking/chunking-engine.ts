/**
 * Adaptive Chunking Engine
 * Applies document-type-specific chunking strategies.
 * Preserves semantic boundaries and adds chunk metadata.
 *
 * Configs based on RAG pipeline specification:
 *   - product_spec: 512 tokens, 50 overlap
 *   - installation_manual: 1024 tokens, 100 overlap
 *   - safety_sheet: 256 tokens, 25 overlap (regulation-aligned)
 *   - diy_guide: 768 tokens, 75 overlap
 *   - policy_document: 512 tokens, 50 overlap
 */

import type { DocumentType } from '../classifier/document-classifier.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ChunkingConfig {
  chunkSize: number;       // tokens (approx 4 chars/token)
  overlapSize: number;     // tokens of overlap between chunks
  semanticBoundaries: boolean;
  preserveStructure: boolean;
}

export interface EnhancedChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  metadata: ChunkMetadata;
  keywords: string[];
  safetyFlags: string[];
}

export interface ChunkMetadata {
  documentType: DocumentType;
  section: string;
  subsection?: string;
  pageNumber?: number;
  chunkSize: number;
  overlapWithPrevious: number;
  confidence: number;
  lastUpdated: string;
}

// ─── Chunking Configurations Per Document Type ────────────────────────────────

export const CHUNKING_CONFIGS: Record<DocumentType, ChunkingConfig> = {
  safety_sheet: {
    chunkSize: 256,
    overlapSize: 25,
    semanticBoundaries: false, // Preserve exact safety text, no semantic splits
    preserveStructure: true,
  },
  product_spec: {
    chunkSize: 512,
    overlapSize: 50,
    semanticBoundaries: true,
    preserveStructure: true,
  },
  installation_manual: {
    chunkSize: 1024,
    overlapSize: 100,
    semanticBoundaries: true,
    preserveStructure: true,
  },
  diy_guide: {
    chunkSize: 768,
    overlapSize: 75,
    semanticBoundaries: true,
    preserveStructure: false,
  },
  policy_document: {
    chunkSize: 512,
    overlapSize: 50,
    semanticBoundaries: true,
    preserveStructure: true,
  },
  inventory_data: {
    chunkSize: 128,
    overlapSize: 0,
    semanticBoundaries: false,
    preserveStructure: true,
  },
  unknown: {
    chunkSize: 512,
    overlapSize: 50,
    semanticBoundaries: true,
    preserveStructure: false,
  },
};

// Safety keywords to flag in chunks
const SAFETY_KEYWORDS = [
  'warning', 'caution', 'danger', 'hazard', 'do not mix',
  'toxic', 'flammable', 'explosive', 'corrosive', 'irritant',
  'load rating', 'weight limit', 'max load', 'voltage', 'ampere',
  'wear ppe', 'protective equipment',
];

// ─── Chunking Engine ──────────────────────────────────────────────────────────

export class ChunkingEngine {
  /**
   * Split a document into enhanced chunks using type-specific configuration.
   */
  chunk(
    documentId: string,
    text: string,
    documentType: DocumentType,
  ): EnhancedChunk[] {
    const config = CHUNKING_CONFIGS[documentType];
    const sections = this.splitIntoSections(text, config);
    const chunks: EnhancedChunk[] = [];
    let chunkIndex = 0;

    for (const section of sections) {
      const rawChunks = this.splitSection(section.content, config);

      for (let i = 0; i < rawChunks.length; i++) {
        const chunkContent = rawChunks[i] ?? '';
        if (chunkContent.trim().length === 0) continue;

        const keywords = this.extractKeywords(chunkContent);
        const safetyFlags = this.detectSafetyFlags(chunkContent);

        chunks.push({
          id: `${documentId}-chunk-${chunkIndex}`,
          documentId,
          chunkIndex: chunkIndex++,
          content: chunkContent.trim(),
          tokenEstimate: Math.ceil(chunkContent.length / 4),
          metadata: {
            documentType,
            section: section.title,
            subsection: section.subsection,
            pageNumber: section.pageNumber,
            chunkSize: config.chunkSize,
            overlapWithPrevious: i > 0 ? config.overlapSize : 0,
            confidence: 0.95,
            lastUpdated: new Date().toISOString(),
          },
          keywords,
          safetyFlags,
        });
      }
    }

    return chunks;
  }

  /**
   * Split document into logical sections (headings, numbered lists, etc.)
   */
  private splitIntoSections(
    text: string,
    config: ChunkingConfig,
  ): Array<{ title: string; subsection?: string; content: string; pageNumber?: number }> {
    if (!config.preserveStructure) {
      return [{ title: 'Document', content: text }];
    }

    const sections: Array<{
      title: string;
      subsection?: string;
      content: string;
      pageNumber?: number;
    }> = [];

    // Split by common section headings: numbered, ALL CAPS, or markdown headers
    const sectionRegex = /^(?:#+\s+|(?:\d+\.)+\s+|[A-Z][A-Z\s]{4,}:?\s*$)/m;
    const parts = text.split(sectionRegex);
    const titles = text.match(sectionRegex) ?? [];

    if (parts.length <= 1) {
      return [{ title: 'Document', content: text }];
    }

    // First part (before any heading)
    if ((parts[0]?.trim().length ?? 0) > 0) {
      sections.push({ title: 'Introduction', content: parts[0] ?? '' });
    }

    // Subsequent sections
    for (let i = 0; i < titles.length; i++) {
      const content = parts[i + 1] ?? '';
      if (content.trim().length > 0) {
        sections.push({
          title: (titles[i] ?? '').trim(),
          content,
        });
      }
    }

    return sections.length > 0 ? sections : [{ title: 'Document', content: text }];
  }

  /**
   * Split section text into overlapping chunks.
   */
  private splitSection(text: string, config: ChunkingConfig): string[] {
    const chars = config.chunkSize * 4;      // ~4 chars per token
    const overlapChars = config.overlapSize * 4;
    const chunks: string[] = [];

    if (text.length <= chars) {
      return [text];
    }

    let start = 0;

    while (start < text.length) {
      let end = start + chars;

      // If semantic boundaries enabled, try to break at sentence/paragraph end
      if (config.semanticBoundaries && end < text.length) {
        const lookback = text.slice(Math.max(start, end - overlapChars), end);
        const sentenceEnd = Math.max(
          lookback.lastIndexOf('.\n'),
          lookback.lastIndexOf('.\r\n'),
          lookback.lastIndexOf('\n\n'),
        );

        if (sentenceEnd > 0) {
          end = end - overlapChars + sentenceEnd + 1;
        }
      }

      end = Math.min(end, text.length);
      chunks.push(text.slice(start, end));

      // Move forward with overlap (don't overlap on last chunk)
      start = end - (end < text.length ? overlapChars : 0);

      // Safety guard to prevent infinite loops
      if (start >= end) start = end;
    }

    return chunks;
  }

  /**
   * Extract top keywords from chunk content (TF-style simple extraction).
   */
  private extractKeywords(text: string): string[] {
    const stopwords = new Set([
      'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
      'with', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been',
      'have', 'has', 'that', 'this', 'it', 'its', 'by', 'from',
    ]);

    const words = text.toLowerCase().match(/\b[a-z]{3,}\b/g) ?? [];
    const freq = new Map<string, number>();

    for (const word of words) {
      if (!stopwords.has(word)) {
        freq.set(word, (freq.get(word) ?? 0) + 1);
      }
    }

    return [...freq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word]) => word);
  }

  /**
   * Detect safety-relevant flags in chunk content.
   */
  private detectSafetyFlags(text: string): string[] {
    const lower = text.toLowerCase();
    return SAFETY_KEYWORDS.filter((kw) => lower.includes(kw.toLowerCase()));
  }
}

// Singleton
export const chunkingEngine = new ChunkingEngine();
