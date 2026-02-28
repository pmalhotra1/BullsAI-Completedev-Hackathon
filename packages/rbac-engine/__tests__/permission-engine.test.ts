/**
 * Unit tests — PermissionEngine
 * Covers: hasPermission, canAccessStore, meetsMinimumLevel,
 *         filterAccessibleResources, getMinimumRoleForResource, getAllPermissions
 */

import { PermissionEngine } from '../src/permission-engine';
import type { UserContext } from '@saks/shared-types';
import { PERMISSION_MATRIX } from '@saks/shared-types';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeCtx(overrides: Partial<UserContext> = {}): UserContext {
  return {
    userId: 'user-001',
    storeId: 'store-042',
    roleId: 'associate',
    storeIds: ['store-042'],
    permissions: [],
    ...overrides,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('PermissionEngine', () => {
  let engine: PermissionEngine;

  beforeEach(() => {
    engine = new PermissionEngine();
  });

  // ── hasPermission ──────────────────────────────────────────────────────────

  describe('hasPermission()', () => {
    it('grants trainee access to product:basic', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'trainee' }), 'product:basic');
      expect(result.granted).toBe(true);
      expect(result.roleId).toBe('trainee');
    });

    it('denies trainee access to inventory:read', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'trainee' }), 'inventory:read');
      expect(result.granted).toBe(false);
    });

    it('grants associate access to policy:read', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'associate' }), 'policy:read');
      expect(result.granted).toBe(true);
    });

    it('denies associate access to product:pricing', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'associate' }), 'product:pricing');
      expect(result.granted).toBe(false);
    });

    it('grants senior_associate access to safety:advanced', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'senior_associate' }), 'safety:advanced');
      expect(result.granted).toBe(true);
    });

    it('denies senior_associate access to safety:critical', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'senior_associate' }), 'safety:critical');
      expect(result.granted).toBe(false);
    });

    it('grants department_manager access to training:manage', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'department_manager' }), 'training:manage');
      expect(result.granted).toBe(true);
    });

    it('grants store_manager access to product:cost_analysis', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'store_manager' }), 'product:cost_analysis');
      expect(result.granted).toBe(true);
    });

    it('grants store_manager access to users:manage', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'store_manager' }), 'users:manage');
      expect(result.granted).toBe(true);
    });

    it('denies store_manager access to roles:manage', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'store_manager' }), 'roles:manage');
      expect(result.granted).toBe(false);
    });

    it('grants regional_manager access to analytics:region', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'regional_manager' }), 'analytics:region');
      expect(result.granted).toBe(true);
    });

    it('denies regional_manager access to analytics:system', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'regional_manager' }), 'analytics:system');
      expect(result.granted).toBe(false);
    });

    it('grants system_admin access to system:config', () => {
      const result = engine.hasPermission(makeCtx({ roleId: 'system_admin' }), 'system:config');
      expect(result.granted).toBe(true);
    });

    it('grants system_admin access to every permission in the matrix', () => {
      const allResources = PERMISSION_MATRIX['system_admin'];
      for (const resource of allResources) {
        const result = engine.hasPermission(makeCtx({ roleId: 'system_admin' }), resource);
        expect(result.granted).toBe(true);
      }
    });

    it('includes reason string in result', () => {
      const granted = engine.hasPermission(makeCtx({ roleId: 'associate' }), 'inventory:read');
      expect(granted.reason).toContain('associate');
      const denied = engine.hasPermission(makeCtx({ roleId: 'trainee' }), 'analytics:store');
      expect(denied.reason).toContain('trainee');
    });
  });

  // ── canAccessStore ────────────────────────────────────────────────────────

  describe('canAccessStore()', () => {
    it('allows system_admin to access any store (storeAccess=all)', () => {
      const ctx = makeCtx({ roleId: 'system_admin', storeId: 'store-001', storeIds: ['store-001'] });
      expect(engine.canAccessStore(ctx, 'store-999').granted).toBe(true);
    });

    it('allows regional_manager to access store in their region', () => {
      const ctx = makeCtx({
        roleId: 'regional_manager',
        storeId: 'store-001',
        storeIds: ['store-001', 'store-042', 'store-100'],
      });
      expect(engine.canAccessStore(ctx, 'store-042').granted).toBe(true);
    });

    it('denies regional_manager access to store outside their region', () => {
      const ctx = makeCtx({
        roleId: 'regional_manager',
        storeId: 'store-001',
        storeIds: ['store-001', 'store-002'],
      });
      expect(engine.canAccessStore(ctx, 'store-999').granted).toBe(false);
    });

    it('allows associate to access their own store', () => {
      const ctx = makeCtx({ roleId: 'associate', storeId: 'store-042' });
      expect(engine.canAccessStore(ctx, 'store-042').granted).toBe(true);
    });

    it('denies associate access to a different store', () => {
      const ctx = makeCtx({ roleId: 'associate', storeId: 'store-042' });
      expect(engine.canAccessStore(ctx, 'store-001').granted).toBe(false);
    });

    it('allows trainee to access their own store', () => {
      const ctx = makeCtx({ roleId: 'trainee', storeId: 'store-010' });
      expect(engine.canAccessStore(ctx, 'store-010').granted).toBe(true);
    });

    it('denies trainee access to a different store', () => {
      const ctx = makeCtx({ roleId: 'trainee', storeId: 'store-010' });
      expect(engine.canAccessStore(ctx, 'store-042').granted).toBe(false);
    });

    it('allows department_manager to access their store (storeAccess=department)', () => {
      const ctx = makeCtx({ roleId: 'department_manager', storeId: 'store-042' });
      expect(engine.canAccessStore(ctx, 'store-042').granted).toBe(true);
    });

    it('returns userId and storeId in result', () => {
      const ctx = makeCtx({ roleId: 'associate', userId: 'emp-999', storeId: 'store-042' });
      const result = engine.canAccessStore(ctx, 'store-042');
      expect(result.userId).toBe('emp-999');
      expect(result.storeId).toBe('store-042');
    });
  });

  // ── meetsMinimumLevel ─────────────────────────────────────────────────────

  describe('meetsMinimumLevel()', () => {
    it('trainee (level 1) meets minimum level 1', () => {
      expect(engine.meetsMinimumLevel('trainee', 1)).toBe(true);
    });

    it('trainee (level 1) does not meet minimum level 2', () => {
      expect(engine.meetsMinimumLevel('trainee', 2)).toBe(false);
    });

    it('associate (level 2) meets minimum level 2', () => {
      expect(engine.meetsMinimumLevel('associate', 2)).toBe(true);
    });

    it('store_manager (level 5) meets minimum level 4', () => {
      expect(engine.meetsMinimumLevel('store_manager', 4)).toBe(true);
    });

    it('system_admin (level 7) meets every level', () => {
      for (let lvl = 1; lvl <= 7; lvl++) {
        expect(engine.meetsMinimumLevel('system_admin', lvl)).toBe(true);
      }
    });
  });

  // ── filterAccessibleResources ─────────────────────────────────────────────

  describe('filterAccessibleResources()', () => {
    it('returns only the resources the role can access', () => {
      const ctx = makeCtx({ roleId: 'associate' });
      const resources = ['product:basic', 'product:pricing', 'inventory:read', 'system:config'] as const;
      const filtered = engine.filterAccessibleResources(ctx, [...resources]);
      expect(filtered).toContain('product:basic');
      expect(filtered).toContain('inventory:read');
      expect(filtered).not.toContain('product:pricing');
      expect(filtered).not.toContain('system:config');
    });

    it('returns all resources for system_admin', () => {
      const ctx = makeCtx({ roleId: 'system_admin' });
      const all = PERMISSION_MATRIX['system_admin'];
      const filtered = engine.filterAccessibleResources(ctx, [...all]);
      expect(filtered).toHaveLength(all.length);
    });

    it('returns empty array for trainee given restricted resources', () => {
      const ctx = makeCtx({ roleId: 'trainee' });
      const filtered = engine.filterAccessibleResources(ctx, ['analytics:region', 'system:config', 'roles:manage']);
      expect(filtered).toHaveLength(0);
    });
  });

  // ── getMinimumRoleForResource ─────────────────────────────────────────────

  describe('getMinimumRoleForResource()', () => {
    it('returns trainee as minimum for product:basic', () => {
      expect(engine.getMinimumRoleForResource('product:basic')).toBe('trainee');
    });

    it('returns senior_associate as minimum for product:pricing', () => {
      expect(engine.getMinimumRoleForResource('product:pricing')).toBe('senior_associate');
    });

    it('returns store_manager as minimum for product:cost_analysis', () => {
      expect(engine.getMinimumRoleForResource('product:cost_analysis')).toBe('store_manager');
    });

    it('returns system_admin as minimum for system:config', () => {
      expect(engine.getMinimumRoleForResource('system:config')).toBe('system_admin');
    });

    it('returns regional_manager as minimum for analytics:region', () => {
      expect(engine.getMinimumRoleForResource('analytics:region')).toBe('regional_manager');
    });

    it('returns system_admin as minimum for analytics:system', () => {
      expect(engine.getMinimumRoleForResource('analytics:system')).toBe('system_admin');
    });
  });

  // ── getAllPermissions ─────────────────────────────────────────────────────

  describe('getAllPermissions()', () => {
    it('returns copy of trainee permissions', () => {
      const perms = engine.getAllPermissions('trainee');
      expect(perms).toEqual(['product:basic', 'training:read', 'safety:basic']);
    });

    it('returns 19 permissions for system_admin', () => {
      const perms = engine.getAllPermissions('system_admin');
      expect(perms.length).toBe(PERMISSION_MATRIX['system_admin'].length);
    });

    it('returns a copy (mutating does not affect original)', () => {
      const perms = engine.getAllPermissions('associate');
      const original = [...perms];
      perms.push('system:config' as any);
      expect(engine.getAllPermissions('associate')).toEqual(original);
    });
  });
});
