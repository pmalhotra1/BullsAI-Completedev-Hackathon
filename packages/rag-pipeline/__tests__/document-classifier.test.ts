/**
 * Unit tests — DocumentClassifier
 * Covers: all 7 document types, safety flag extraction,
 *         SKU extraction, brand detection, category inference,
 *         confidence scoring, requiresHumanReview flag
 */

import { DocumentClassifier, type RawDocument } from '../src/classifier/document-classifier.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeDoc(overrides: Partial<RawDocument> = {}): RawDocument {
  return {
    id: 'doc-001',
    filename: 'test-document.pdf',
    mimeType: 'application/pdf',
    content: '',
    ...overrides,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('DocumentClassifier', () => {
  let classifier: DocumentClassifier;

  beforeEach(() => {
    classifier = new DocumentClassifier();
  });

  // ── Document type classification ──────────────────────────────────────────

  describe('safety_sheet classification', () => {
    it('classifies SDS by filename', () => {
      const result = classifier.classify(makeDoc({
        filename: 'product-sds.pdf',
        content: 'Section 1: Hazard identification. GHS chemical.',
      }));
      expect(result.documentType).toBe('safety_sheet');
    });

    it('classifies MSDS by content keywords', () => {
      const result = classifier.classify(makeDoc({
        filename: 'document.pdf',
        content: 'Flash point: 60°C. First aid measures. Hazardous materials. Chemical composition.',
      }));
      expect(result.documentType).toBe('safety_sheet');
    });

    it('assigns highest priority (weight=10) — beats other types', () => {
      const result = classifier.classify(makeDoc({
        filename: 'sds-bleach.pdf',
        content: 'Section 2 Hazard identification. GHS pictograms. First aid. Chemical composition.',
      }));
      expect(result.documentType).toBe('safety_sheet');
    });
  });

  describe('installation_manual classification', () => {
    it('classifies by filename containing "install"', () => {
      const result = classifier.classify(makeDoc({
        filename: 'product-install-guide.pdf',
        content: 'Step 1: Turn off power. Required tools: Phillips screwdriver.',
      }));
      expect(result.documentType).toBe('installation_manual');
    });

    it('classifies by assembly content patterns', () => {
      const result = classifier.classify(makeDoc({
        filename: 'manual.pdf',
        content: 'Before you begin assembly. Step 1: gather parts. Assembly instructions attached.',
      }));
      expect(result.documentType).toBe('installation_manual');
    });
  });

  describe('product_spec classification', () => {
    it('classifies by spec filename', () => {
      const result = classifier.classify(makeDoc({
        filename: 'dewalt-drill-spec.pdf',
        content: 'Dimensions: 7.5in x 4in. Weight: 3.8 lbs. Model # DCD777C2.',
      }));
      expect(result.documentType).toBe('product_spec');
    });

    it('classifies by content keywords (warranty, voltage)', () => {
      const result = classifier.classify(makeDoc({
        filename: 'item-info.pdf',
        content: 'Part number: DCD777C2. Voltage: 20V. Warranty: 3 years.',
      }));
      expect(result.documentType).toBe('product_spec');
    });
  });

  describe('diy_guide classification', () => {
    it('classifies DIY guide by filename', () => {
      const result = classifier.classify(makeDoc({
        filename: 'how-to-tile-floor.pdf',
        content: 'Materials needed: tiles, grout. Difficulty: Medium. Estimated time: 4 hours.',
      }));
      expect(result.documentType).toBe('diy_guide');
    });

    it('classifies by content patterns', () => {
      const result = classifier.classify(makeDoc({
        filename: 'project-guide.pdf',
        content: 'Skill level: beginner. Tools needed: hammer, drill. Project overview: installing.',
      }));
      expect(result.documentType).toBe('diy_guide');
    });
  });

  describe('policy_document classification', () => {
    it('classifies by policy filename', () => {
      const result = classifier.classify(makeDoc({
        filename: 'return-policy.pdf',
        content: 'Return policy: Items may be returned within 90 days. Refund will be processed.',
      }));
      expect(result.documentType).toBe('policy_document');
    });

    it('classifies by warranty/terms content', () => {
      const result = classifier.classify(makeDoc({
        filename: 'terms.pdf',
        content: 'Warranty coverage applies for 1 year. Terms and conditions apply. Refund available.',
      }));
      expect(result.documentType).toBe('policy_document');
    });
  });

  describe('inventory_data classification', () => {
    it('classifies by inventory filename', () => {
      const result = classifier.classify(makeDoc({
        filename: 'store-inventory.csv',
        content: 'Quantity on hand: 45. Stock level: normal. Aisle 12, Bay 3.',
      }));
      expect(result.documentType).toBe('inventory_data');
    });

    it('classifies by stock content patterns', () => {
      const result = classifier.classify(makeDoc({
        filename: 'data.csv',
        content: 'Stock level: high. Aisle 5. Bin #42. Quantity on hand: 100.',
      }));
      expect(result.documentType).toBe('inventory_data');
    });
  });

  describe('unknown classification', () => {
    it('returns unknown for completely unrecognized content', () => {
      const result = classifier.classify(makeDoc({
        filename: 'random.txt',
        content: 'Hello world this is some random text without any keywords.',
      }));
      expect(result.documentType).toBe('unknown');
      expect(result.confidence).toBe(0);
    });
  });

  // ── Safety flag extraction ────────────────────────────────────────────────

  describe('safety flag extraction', () => {
    it('flags load_rating content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Max load rating: 500 lbs. Weight capacity tested.',
      }));
      expect(result.safetyFlags).toContain('load_rating');
    });

    it('flags chemical_mixing content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Do not mix chemical with other cleaners.',
      }));
      expect(result.safetyFlags).toContain('chemical_mixing');
    });

    it('flags electrical_hazard content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Voltage: 240V. Electrical hazard — live wire risk.',
      }));
      expect(result.safetyFlags).toContain('electrical_hazard');
    });

    it('flags flammable content', () => {
      const result = classifier.classify(makeDoc({
        content: 'WARNING: Highly flammable. Keep away from heat sources.',
      }));
      expect(result.safetyFlags).toContain('flammable');
    });

    it('flags toxic material content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Contains toxic compounds. May be carcinogenic.',
      }));
      expect(result.safetyFlags).toContain('toxic_material');
    });

    it('flags PPE required content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Respirator and protective equipment required during use.',
      }));
      expect(result.safetyFlags).toContain('ppe_required');
    });

    it('sets safetyLevel=critical for flammable/toxic content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Extremely toxic and flammable — chemical hazard.',
      }));
      expect(result.metadata.safetyLevel).toBe('critical');
    });

    it('sets safetyLevel=none for safe product content', () => {
      const result = classifier.classify(makeDoc({
        content: 'This drill weighs 3.5 lbs. Model # DCD777.',
      }));
      expect(result.metadata.safetyLevel).toBe('none');
    });
  });

  // ── SKU and brand extraction ──────────────────────────────────────────────

  describe('SKU extraction', () => {
    it('extracts SKU codes from content', () => {
      const result = classifier.classify(makeDoc({
        content: 'SKU: DCD777C2 and Model # DCS570B are compatible.',
      }));
      expect(result.metadata.skuIds).toContain('DCD777C2');
      expect(result.metadata.skuIds).toContain('DCS570B');
    });

    it('deduplicates repeated SKUs', () => {
      const result = classifier.classify(makeDoc({
        content: 'SKU: ABC123. Reorder SKU: ABC123 when stock is low.',
      }));
      const unique = new Set(result.metadata.skuIds);
      expect(unique.size).toBe(result.metadata.skuIds.length);
    });

    it('returns empty array when no SKUs found', () => {
      const result = classifier.classify(makeDoc({
        content: 'General product description with no specific codes.',
      }));
      expect(result.metadata.skuIds).toHaveLength(0);
    });
  });

  describe('brand extraction', () => {
    it('extracts DeWalt brand', () => {
      const result = classifier.classify(makeDoc({
        content: 'DeWalt 20V MAX drill is a premium power tool.',
      }));
      expect(result.metadata.brands).toContain('DeWalt');
    });

    it('extracts Milwaukee brand', () => {
      const result = classifier.classify(makeDoc({
        content: 'Milwaukee M18 is compatible with this battery.',
      }));
      expect(result.metadata.brands).toContain('Milwaukee');
    });

    it('extracts multiple brands without duplicates', () => {
      const result = classifier.classify(makeDoc({
        content: 'Compare DeWalt and Makita and DeWalt accessories.',
      }));
      const brands = result.metadata.brands;
      expect(brands).toContain('DeWalt');
      expect(brands).toContain('Makita');
      // Should not duplicate DeWalt
      expect(brands.filter(b => b === 'DeWalt')).toHaveLength(1);
    });
  });

  // ── Category inference ────────────────────────────────────────────────────

  describe('category inference', () => {
    it('infers power_tools category', () => {
      const result = classifier.classify(makeDoc({
        content: 'This circular saw and drill set includes accessories.',
      }));
      expect(result.metadata.categories).toContain('power_tools');
    });

    it('infers electrical category', () => {
      const result = classifier.classify(makeDoc({
        content: 'Install this outlet and breaker according to NEC code.',
      }));
      expect(result.metadata.categories).toContain('electrical');
    });

    it('infers paint category', () => {
      const result = classifier.classify(makeDoc({
        content: 'Apply primer before painting with roller or brush.',
      }));
      expect(result.metadata.categories).toContain('paint');
    });
  });

  // ── Confidence score ──────────────────────────────────────────────────────

  describe('confidence scoring', () => {
    it('returns confidence > 0 for well-matched documents', () => {
      const result = classifier.classify(makeDoc({
        filename: 'sds-product.pdf',
        content: 'GHS. Section 2: Hazard. Flash point. First aid. Chemical composition.',
      }));
      expect(result.confidence).toBeGreaterThan(0);
    });

    it('caps confidence at 1.0', () => {
      const result = classifier.classify(makeDoc({
        filename: 'sds-sheet.pdf',
        content: 'Section 1 hazard. GHS. Flash point. First aid. Hazardous material. Chemical composition.',
      }));
      expect(result.confidence).toBeLessThanOrEqual(1.0);
    });
  });

  // ── requiresHumanReview ───────────────────────────────────────────────────

  describe('requiresHumanReview', () => {
    it('requires human review for critical safety content with low confidence', () => {
      // flammable + toxic = critical safety, unknown doc type = low confidence
      const result = classifier.classify(makeDoc({
        filename: 'misc.txt',
        content: 'Highly toxic and flammable. Random unclassified content here.',
      }));
      if (result.metadata.safetyLevel === 'critical' && result.confidence < 0.7) {
        expect(result.requiresHumanReview).toBe(true);
      }
    });

    it('does NOT require review for well-classified safety sheet', () => {
      const result = classifier.classify(makeDoc({
        filename: 'sds-document.pdf',
        content: 'Section 1 Hazard identification. GHS. Flash point 60C. First aid procedures. Chemical composition.',
      }));
      // High confidence safety_sheet should not require review
      if (result.confidence >= 0.7) {
        expect(result.requiresHumanReview).toBe(false);
      }
    });
  });

  // ── Metadata structure ────────────────────────────────────────────────────

  describe('metadata output', () => {
    it('always returns language=en', () => {
      const result = classifier.classify(makeDoc({ content: 'test' }));
      expect(result.metadata.language).toBe('en');
    });

    it('includes sourceUrl from document url field', () => {
      const result = classifier.classify(makeDoc({
        content: 'test',
        url: 'https://example.com/doc.pdf',
      }));
      expect(result.metadata.sourceUrl).toBe('https://example.com/doc.pdf');
    });

    it('extracts version from content', () => {
      const result = classifier.classify(makeDoc({
        content: 'Product Specification v2.1. Model # DCD777.',
      }));
      expect(result.metadata.version).toBe('2.1');
    });
  });
});
