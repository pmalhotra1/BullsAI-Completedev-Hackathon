/**
 * Unit tests — PIIDetector
 * Covers: detect(), hasPII(), redact()
 * PII types: EMAIL, PHONE, SSN, CREDIT_CARD, EMPLOYEE_ID, IP_ADDRESS
 */

import { PIIDetector } from '../src/pii-detector';

describe('PIIDetector', () => {
  let detector: PIIDetector;

  beforeEach(() => {
    detector = new PIIDetector();
  });

  // ── detect() ───────────────────────────────────────────────────────────────

  describe('detect()', () => {
    describe('EMAIL detection', () => {
      it('detects a standard email address', () => {
        const result = detector.detect('Contact me at john.doe@example.com for help.');
        expect(result.detected).toBe(true);
        expect(result.entities).toHaveLength(1);
        expect(result.entities[0].type).toBe('EMAIL');
        expect(result.entities[0].value).toBe('john.doe@example.com');
      });

      it('detects email with subdomain', () => {
        const result = detector.detect('Email: support@store.company.org');
        expect(result.entities.some(e => e.type === 'EMAIL')).toBe(true);
      });

      it('redacts email from text', () => {
        const result = detector.detect('Reach john@test.com for details.', true);
        expect(result.redactedText).toContain('[EMAIL_REDACTED]');
        expect(result.redactedText).not.toContain('john@test.com');
      });
    });

    describe('PHONE detection', () => {
      it('detects 10-digit phone number', () => {
        const result = detector.detect('Call 555-867-5309 for assistance.');
        expect(result.entities.some(e => e.type === 'PHONE')).toBe(true);
      });

      it('detects phone with dots', () => {
        const result = detector.detect('Phone: 800.123.4567');
        expect(result.entities.some(e => e.type === 'PHONE')).toBe(true);
      });

      it('redacts phone from text', () => {
        const result = detector.detect('My number is (212) 555-1234.', true);
        expect(result.redactedText).toContain('[PHONE_REDACTED]');
        expect(result.redactedText).not.toContain('555-1234');
      });
    });

    describe('SSN detection', () => {
      it('detects SSN in XXX-XX-XXXX format', () => {
        const result = detector.detect('SSN: 123-45-6789');
        expect(result.entities.some(e => e.type === 'SSN')).toBe(true);
      });

      it('redacts SSN from text', () => {
        const result = detector.detect('Employee SSN is 987-65-4321.', true);
        expect(result.redactedText).toContain('[SSN_REDACTED]');
        expect(result.redactedText).not.toContain('987-65-4321');
      });

      it('does not detect partial SSN patterns', () => {
        const result = detector.detect('Code 123-456 used here');
        expect(result.entities.some(e => e.type === 'SSN')).toBe(false);
      });
    });

    describe('CREDIT_CARD detection', () => {
      it('detects Visa card number', () => {
        const result = detector.detect('Card number: 4532015112830366');
        expect(result.entities.some(e => e.type === 'CREDIT_CARD')).toBe(true);
      });

      it('detects Mastercard number', () => {
        const result = detector.detect('Payment: 5425233430109903');
        expect(result.entities.some(e => e.type === 'CREDIT_CARD')).toBe(true);
      });

      it('redacts credit card from text', () => {
        const result = detector.detect('Charge 4532015112830366 please.', true);
        expect(result.redactedText).toContain('[CC_REDACTED]');
        expect(result.redactedText).not.toContain('4532015112830366');
      });
    });

    describe('EMPLOYEE_ID detection', () => {
      it('detects employee ID in EMP-XXXXX format', () => {
        const result = detector.detect('Logged in as EMP-A1B2C3');
        expect(result.entities.some(e => e.type === 'EMPLOYEE_ID')).toBe(true);
      });

      it('detects longer employee ID', () => {
        const result = detector.detect('Associate ID: EMP-12345678');
        expect(result.entities.some(e => e.type === 'EMPLOYEE_ID')).toBe(true);
      });

      it('redacts employee ID from text', () => {
        const result = detector.detect('ID: EMP-XY123.', true);
        expect(result.redactedText).toContain('[EMP_ID_REDACTED]');
        expect(result.redactedText).not.toContain('EMP-XY123');
      });
    });

    describe('IP_ADDRESS detection', () => {
      it('detects IPv4 address', () => {
        const result = detector.detect('Request from 192.168.1.100');
        expect(result.entities.some(e => e.type === 'IP_ADDRESS')).toBe(true);
      });

      it('redacts IP address from text', () => {
        const result = detector.detect('Blocked: 10.0.0.1', true);
        expect(result.redactedText).toContain('[IP_REDACTED]');
        expect(result.redactedText).not.toContain('10.0.0.1');
      });
    });

    describe('multiple PII entities', () => {
      it('detects multiple PII types in one string', () => {
        const text = 'John at john@example.com, SSN 123-45-6789, call 555-867-5309';
        const result = detector.detect(text);
        const types = result.entities.map(e => e.type);
        expect(types).toContain('EMAIL');
        expect(types).toContain('SSN');
        expect(types).toContain('PHONE');
      });

      it('redacts all PII types in one pass', () => {
        const text = 'Email: a@b.com, SSN: 111-22-3333';
        const result = detector.detect(text, true);
        expect(result.redactedText).toContain('[EMAIL_REDACTED]');
        expect(result.redactedText).toContain('[SSN_REDACTED]');
        expect(result.redactedText).not.toContain('a@b.com');
        expect(result.redactedText).not.toContain('111-22-3333');
      });

      it('includes entity positions (startIndex, endIndex)', () => {
        const text = 'hi@test.com is the email';
        const result = detector.detect(text);
        const emailEntity = result.entities.find(e => e.type === 'EMAIL');
        expect(emailEntity).toBeDefined();
        expect(emailEntity!.startIndex).toBeGreaterThanOrEqual(0);
        expect(emailEntity!.endIndex).toBeGreaterThan(emailEntity!.startIndex);
      });

      it('returns 0.95 confidence for all rule-based detections', () => {
        const result = detector.detect('test@mail.com');
        expect(result.entities[0].confidence).toBe(0.95);
      });
    });

    describe('clean text (no PII)', () => {
      it('returns detected=false for clean text', () => {
        const result = detector.detect('What is the load capacity of SKU-48291?');
        expect(result.detected).toBe(false);
        expect(result.entities).toHaveLength(0);
      });

      it('returns redactedText equal to original when no PII', () => {
        const text = 'How do I install this outlet?';
        const result = detector.detect(text, true);
        expect(result.redactedText).toBe(text);
      });
    });

    describe('redact=false option', () => {
      it('does not populate redactedText when redact=false', () => {
        const result = detector.detect('email@example.com', false);
        expect(result.redactedText).toBeUndefined();
      });
    });

    describe('performance', () => {
      it('completes detection in under 50ms', () => {
        const text = 'user@example.com, 555-123-4567, 123-45-6789';
        const result = detector.detect(text);
        expect(result.detectionTimeMs).toBeLessThan(50);
      });
    });
  });

  // ── hasPII() ───────────────────────────────────────────────────────────────

  describe('hasPII()', () => {
    it('returns true for text containing an email', () => {
      expect(detector.hasPII('Send to user@domain.com')).toBe(true);
    });

    it('returns true for text containing a phone', () => {
      expect(detector.hasPII('Call 800-555-1212')).toBe(true);
    });

    it('returns false for clean product query', () => {
      expect(detector.hasPII('What are the specs for the DEWALT drill?')).toBe(false);
    });

    it('returns false for empty string', () => {
      expect(detector.hasPII('')).toBe(false);
    });
  });

  // ── redact() ──────────────────────────────────────────────────────────────

  describe('redact()', () => {
    it('returns sanitized text with email removed', () => {
      const clean = detector.redact('Contact admin@store.com for help.');
      expect(clean).toContain('[EMAIL_REDACTED]');
      expect(clean).not.toContain('admin@store.com');
    });

    it('returns original text when no PII found', () => {
      const text = 'The DEWALT drill weighs 4.5 lbs.';
      expect(detector.redact(text)).toBe(text);
    });
  });
});
