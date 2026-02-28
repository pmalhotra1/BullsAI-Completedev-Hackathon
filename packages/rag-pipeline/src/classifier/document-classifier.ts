/**
 * Document Classifier
 * Classifies incoming documents into 5 types and extracts metadata.
 * Used by the ingestion pipeline before chunking.
 */

// ─── Document Types ───────────────────────────────────────────────────────────

export type DocumentType =
  | 'product_spec'
  | 'installation_manual'
  | 'safety_sheet'
  | 'inventory_data'
  | 'diy_guide'
  | 'policy_document'
  | 'unknown';

export interface RawDocument {
  id: string;
  filename: string;
  mimeType: string;
  content: string | Buffer;
  url?: string;
  sourceSystem?: string;
  metadata?: Record<string, unknown>;
}

export interface DocumentMetadata {
  documentType: DocumentType;
  skuIds: string[];
  categories: string[];
  brands: string[];
  safetyLevel: 'none' | 'low' | 'medium' | 'high' | 'critical';
  language: string;
  sourceUrl?: string;
  version?: string;
  lastModified?: Date;
  pageCount?: number;
}

export interface ClassificationResult {
  documentType: DocumentType;
  confidence: number;
  metadata: DocumentMetadata;
  safetyFlags: string[];
  requiresHumanReview: boolean;
}

// ─── Classifier Patterns ──────────────────────────────────────────────────────

/**
 * Keyword-based classification heuristics.
 * In production, a fine-tuned classifier would replace these patterns.
 */
const CLASSIFICATION_RULES: Array<{
  type: DocumentType;
  filePatterns: RegExp[];
  contentPatterns: RegExp[];
  weight: number;
}> = [
  {
    type: 'safety_sheet',
    filePatterns: [/sds/i, /msds/i, /safety.?data.?sheet/i, /hazmat/i],
    contentPatterns: [
      /section\s+\d+.*hazard/i,
      /ghs/i,
      /flash.?point/i,
      /first.?aid/i,
      /hazardous.*material/i,
      /chemical.*composition/i,
    ],
    weight: 10, // Safety sheets get highest priority classification
  },
  {
    type: 'installation_manual',
    filePatterns: [/install/i, /setup/i, /assembly/i, /guide/i],
    contentPatterns: [
      /step\s+\d+/i,
      /required\s+tools/i,
      /before\s+you\s+begin/i,
      /installation\s+guide/i,
      /assembly\s+instructions/i,
    ],
    weight: 7,
  },
  {
    type: 'product_spec',
    filePatterns: [/spec/i, /datasheet/i, /product.?info/i, /sku/i],
    contentPatterns: [
      /dimensions:/i,
      /weight:/i,
      /model\s+#/i,
      /part\s+number/i,
      /warranty:/i,
      /voltage:/i,
    ],
    weight: 6,
  },
  {
    type: 'diy_guide',
    filePatterns: [/diy/i, /how.?to/i, /project/i, /tutorial/i],
    contentPatterns: [
      /materials\s+needed/i,
      /difficulty:/i,
      /estimated\s+time/i,
      /skill\s+level/i,
      /tools\s+needed/i,
      /project\s+overview/i,
    ],
    weight: 5,
  },
  {
    type: 'policy_document',
    filePatterns: [/policy/i, /return/i, /warranty/i, /terms/i],
    contentPatterns: [
      /return\s+policy/i,
      /within\s+\d+\s+days/i,
      /refund/i,
      /warranty\s+coverage/i,
      /terms\s+and\s+conditions/i,
    ],
    weight: 5,
  },
  {
    type: 'inventory_data',
    filePatterns: [/inventory/i, /stock/i, /sku.?list/i],
    contentPatterns: [/quantity.?on.?hand/i, /stock.?level/i, /aisle/i, /bay/i, /bin\s+#/i],
    weight: 5,
  },
];

// ─── Safety Content Patterns ──────────────────────────────────────────────────

const SAFETY_FLAGS_PATTERNS: Array<{ pattern: RegExp; flag: string; level: DocumentMetadata['safetyLevel'] }> = [
  { pattern: /load.?rating|weight.?capacity|max.?load/i, flag: 'load_rating', level: 'high' },
  { pattern: /mix.{0,30}chemical|chemical.{0,30}mix|do.?not.?mix/i, flag: 'chemical_mixing', level: 'critical' },
  { pattern: /volt|ampere|electrical\s+hazard|live\s+wire/i, flag: 'electrical_hazard', level: 'high' },
  { pattern: /flammable|combustible|explosive/i, flag: 'flammable', level: 'critical' },
  { pattern: /toxic|poison|carcinogen/i, flag: 'toxic_material', level: 'critical' },
  { pattern: /respirator|protective\s+equipment|ppe/i, flag: 'ppe_required', level: 'medium' },
];

// ─── SKU Extraction Pattern ────────────────────────────────────────────────────

const SKU_PATTERN = /\b(?:SKU|Model|Part\s*#|Item\s*#)[:\s]*([A-Z0-9-]{4,20})\b/gi;
const BRAND_PATTERN = /\b(DeWalt|Makita|Milwaukee|Ryobi|Bosch|Stanley|Black\+Decker|Ridgid|Husky|Kobalt|Werner|Gorilla|3M)\b/g;

// ─── Document Classifier ──────────────────────────────────────────────────────

export class DocumentClassifier {
  /**
   * Classify a raw document and extract metadata.
   */
  classify(doc: RawDocument): ClassificationResult {
    const textContent = this.extractText(doc);
    const filename = doc.filename.toLowerCase();

    // Score each document type
    const scores: Record<DocumentType, number> = {
      product_spec: 0,
      installation_manual: 0,
      safety_sheet: 0,
      inventory_data: 0,
      diy_guide: 0,
      policy_document: 0,
      unknown: 0,
    };

    for (const rule of CLASSIFICATION_RULES) {
      let score = 0;

      // File name patterns
      for (const pattern of rule.filePatterns) {
        if (pattern.test(filename)) score += rule.weight * 2;
      }

      // Content patterns
      for (const pattern of rule.contentPatterns) {
        if (pattern.test(textContent)) score += rule.weight;
      }

      scores[rule.type] = (scores[rule.type] ?? 0) + score;
    }

    // Find highest scoring type
    let maxScore = 0;
    let documentType: DocumentType = 'unknown';
    for (const [type, score] of Object.entries(scores)) {
      if (score > maxScore) {
        maxScore = score;
        documentType = type as DocumentType;
      }
    }

    const confidence = maxScore > 0 ? Math.min(maxScore / 30, 1.0) : 0;

    // Extract safety flags
    const safetyFlags: string[] = [];
    let highestSafetyLevel: DocumentMetadata['safetyLevel'] = 'none';
    const safetyLevelOrder = ['none', 'low', 'medium', 'high', 'critical'];

    for (const { pattern, flag, level } of SAFETY_FLAGS_PATTERNS) {
      if (pattern.test(textContent)) {
        safetyFlags.push(flag);
        if (safetyLevelOrder.indexOf(level) > safetyLevelOrder.indexOf(highestSafetyLevel)) {
          highestSafetyLevel = level;
        }
      }
    }

    // Extract SKUs
    const skuIds: string[] = [];
    let skuMatch: RegExpExecArray | null;
    const skuRegex = new RegExp(SKU_PATTERN.source, SKU_PATTERN.flags);
    while ((skuMatch = skuRegex.exec(textContent)) !== null) {
      if (skuMatch[1]) skuIds.push(skuMatch[1]);
    }

    // Extract brands
    const brands: string[] = [];
    let brandMatch: RegExpExecArray | null;
    const brandRegex = new RegExp(BRAND_PATTERN.source, BRAND_PATTERN.flags);
    while ((brandMatch = brandRegex.exec(textContent)) !== null) {
      if (brandMatch[0] && !brands.includes(brandMatch[0])) {
        brands.push(brandMatch[0]);
      }
    }

    const metadata: DocumentMetadata = {
      documentType,
      skuIds: [...new Set(skuIds)],
      categories: this.inferCategories(textContent),
      brands: [...new Set(brands)],
      safetyLevel: highestSafetyLevel,
      language: 'en',
      sourceUrl: doc.url,
      version: this.extractVersion(textContent),
    };

    return {
      documentType,
      confidence,
      metadata,
      safetyFlags,
      // Require human review for critical safety content with low classifier confidence
      requiresHumanReview: highestSafetyLevel === 'critical' && confidence < 0.7,
    };
  }

  private extractText(doc: RawDocument): string {
    if (typeof doc.content === 'string') return doc.content;
    return doc.content.toString('utf-8');
  }

  private inferCategories(text: string): string[] {
    const categories: string[] = [];
    const categoryPatterns: Array<[string, RegExp]> = [
      ['power_tools', /drill|saw|grinder|sander|router|jigsaw|circular/i],
      ['hand_tools', /wrench|hammer|screwdriver|pliers|chisel|level/i],
      ['electrical', /outlet|breaker|wire|conduit|switch|panel/i],
      ['plumbing', /pipe|fitting|valve|faucet|toilet|drain|pvc/i],
      ['paint', /paint|primer|stain|brush|roller|coating/i],
      ['lumber', /lumber|board|plywood|mdf|studs|joists/i],
      ['fasteners', /screw|bolt|nail|anchor|washer|nut/i],
      ['safety', /helmet|glove|goggles|respirator|harness|ppe/i],
      ['chemicals', /cleaner|solvent|adhesive|sealant|caulk|epoxy/i],
      ['flooring', /tile|hardwood|laminate|vinyl|carpet|subfloor/i],
    ];

    for (const [category, pattern] of categoryPatterns) {
      if (pattern.test(text)) categories.push(category);
    }

    return categories;
  }

  private extractVersion(text: string): string | undefined {
    const versionMatch = /(?:version|rev|revision|v)\s*\.?\s*(\d+[\.\d]*)/i.exec(text);
    return versionMatch?.[1];
  }
}

// Singleton
export const documentClassifier = new DocumentClassifier();
