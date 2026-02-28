/**
 * Permission Engine
 * Evaluates role-based permissions, validates resource access,
 * and enforces store-level data isolation.
 */

import {
  PERMISSION_MATRIX,
  ROLE_REGISTRY,
  type RoleId,
  type PermissionResource,
  type UserContext,
} from '@saks/shared-types';

// ─── Permission Evaluation Result ────────────────────────────────────────────

export interface PermissionResult {
  granted: boolean;
  roleId: RoleId;
  resource: PermissionResource;
  reason: string;
}

export interface StoreAccessResult {
  granted: boolean;
  storeId: string;
  userId: string;
  reason: string;
}

// ─── Permission Engine ────────────────────────────────────────────────────────

export class PermissionEngine {
  /**
   * Check if a user has access to a specific resource.
   * Applies role hierarchy + store-level isolation.
   */
  hasPermission(
    userContext: UserContext,
    resource: PermissionResource,
  ): PermissionResult {
    const allowedResources = PERMISSION_MATRIX[userContext.roleId];

    const granted = allowedResources.includes(resource);

    return {
      granted,
      roleId: userContext.roleId,
      resource,
      reason: granted
        ? `Role '${userContext.roleId}' has permission for '${resource}'`
        : `Role '${userContext.roleId}' does not have permission for '${resource}'`,
    };
  }

  /**
   * Check if a user can access a specific store's data.
   * Enforces store-level isolation based on role scope.
   */
  canAccessStore(userContext: UserContext, targetStoreId: string): StoreAccessResult {
    const role = ROLE_REGISTRY[userContext.roleId];

    // System admins have full access
    if (role.storeAccess === 'all') {
      return { granted: true, storeId: targetStoreId, userId: userContext.userId, reason: 'System admin has all-store access' };
    }

    // Regional managers can access all stores in their region
    if (role.storeAccess === 'region') {
      const hasAccess = userContext.storeIds.includes(targetStoreId);
      return {
        granted: hasAccess,
        storeId: targetStoreId,
        userId: userContext.userId,
        reason: hasAccess
          ? 'Regional manager has access to this store'
          : 'Store not in manager\'s region',
      };
    }

    // Store-level roles: must match primary store
    if (role.storeAccess === 'single' || role.storeAccess === 'department') {
      const granted = userContext.storeId === targetStoreId;
      return {
        granted,
        storeId: targetStoreId,
        userId: userContext.userId,
        reason: granted
          ? 'User belongs to this store'
          : 'User does not belong to this store',
      };
    }

    return {
      granted: false,
      storeId: targetStoreId,
      userId: userContext.userId,
      reason: 'Unknown store access scope',
    };
  }

  /**
   * Check if a role level meets the minimum required level.
   */
  meetsMinimumLevel(roleId: RoleId, minimumLevel: number): boolean {
    return ROLE_REGISTRY[roleId].level >= minimumLevel;
  }

  /**
   * Filter a list of resources to only those accessible by the user's role.
   */
  filterAccessibleResources(
    userContext: UserContext,
    resources: PermissionResource[],
  ): PermissionResource[] {
    const allowedResources = PERMISSION_MATRIX[userContext.roleId];
    return resources.filter((r) => allowedResources.includes(r));
  }

  /**
   * Determine if a privilege escalation path is valid.
   * Returns the minimum role required for the resource.
   */
  getMinimumRoleForResource(resource: PermissionResource): RoleId | null {
    for (const roleId of ['trainee', 'associate', 'senior_associate', 'department_manager', 'store_manager', 'regional_manager', 'system_admin'] as RoleId[]) {
      if (PERMISSION_MATRIX[roleId].includes(resource)) {
        return roleId;
      }
    }
    return null;
  }

  /**
   * Check all permissions for a user in bulk (for JWT payload generation).
   */
  getAllPermissions(roleId: RoleId): PermissionResource[] {
    return [...PERMISSION_MATRIX[roleId]];
  }
}

// Singleton export
export const permissionEngine = new PermissionEngine();
