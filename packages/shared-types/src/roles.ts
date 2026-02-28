/**
 * Role-Based Access Control (RBAC) Type Definitions
 * Defines the 7-tier role hierarchy for the Store Associate Knowledge System
 */

// ─── Role Definitions ─────────────────────────────────────────────────────────

/** System role identifiers in ascending privilege order */
export type RoleId =
  | 'trainee'
  | 'associate'
  | 'senior_associate'
  | 'department_manager'
  | 'store_manager'
  | 'regional_manager'
  | 'system_admin';

/** Numeric privilege level (higher = more access) */
export type RoleLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Store access scope */
export type StoreAccessScope = 'single' | 'department' | 'region' | 'all';

/** Role definition with privilege metadata */
export interface Role {
  id: RoleId;
  level: RoleLevel;
  displayName: string;
  description: string;
  storeAccess: StoreAccessScope;
  sessionTimeoutSeconds: number;
  maxConcurrentSessions: number;
  mfaRequired: boolean;
}

/** Complete role registry */
export const ROLE_REGISTRY: Record<RoleId, Role> = {
  trainee: {
    id: 'trainee',
    level: 1,
    displayName: 'Trainee',
    description: 'Training-focused read-only access',
    storeAccess: 'single',
    sessionTimeoutSeconds: 3600, // 1 hour
    maxConcurrentSessions: 1,
    mfaRequired: false,
  },
  associate: {
    id: 'associate',
    level: 2,
    displayName: 'Associate',
    description: 'Standard store associate access',
    storeAccess: 'single',
    sessionTimeoutSeconds: 7200, // 2 hours
    maxConcurrentSessions: 2,
    mfaRequired: false,
  },
  senior_associate: {
    id: 'senior_associate',
    level: 3,
    displayName: 'Senior Associate',
    description: 'Enhanced product and safety access',
    storeAccess: 'single',
    sessionTimeoutSeconds: 14400, // 4 hours
    maxConcurrentSessions: 3,
    mfaRequired: false,
  },
  department_manager: {
    id: 'department_manager',
    level: 4,
    displayName: 'Department Manager',
    description: 'Department-specific management access',
    storeAccess: 'department',
    sessionTimeoutSeconds: 14400, // 4 hours
    maxConcurrentSessions: 5,
    mfaRequired: false,
  },
  store_manager: {
    id: 'store_manager',
    level: 5,
    displayName: 'Store Manager',
    description: 'Complete store-level management',
    storeAccess: 'single',
    sessionTimeoutSeconds: 28800, // 8 hours
    maxConcurrentSessions: 10,
    mfaRequired: true,
  },
  regional_manager: {
    id: 'regional_manager',
    level: 6,
    displayName: 'Regional Manager',
    description: 'Multi-store regional oversight',
    storeAccess: 'region',
    sessionTimeoutSeconds: 28800, // 8 hours
    maxConcurrentSessions: 15,
    mfaRequired: true,
  },
  system_admin: {
    id: 'system_admin',
    level: 7,
    displayName: 'System Administrator',
    description: 'Complete system administration',
    storeAccess: 'all',
    sessionTimeoutSeconds: 28800, // 8 hours
    maxConcurrentSessions: 20,
    mfaRequired: true,
  },
};

// ─── Permission Categories ────────────────────────────────────────────────────

/** Permission action types */
export type PermissionAction = 'read' | 'write' | 'delete' | 'manage' | 'admin';

/** Permission resource categories */
export type PermissionResource =
  | 'product:basic'
  | 'product:pricing'
  | 'product:cost_analysis'
  | 'inventory:read'
  | 'inventory:modify'
  | 'inventory:costs'
  | 'safety:basic'
  | 'safety:advanced'
  | 'safety:critical'
  | 'policy:read'
  | 'training:read'
  | 'training:manage'
  | 'analytics:store'
  | 'analytics:region'
  | 'analytics:system'
  | 'users:read'
  | 'users:manage'
  | 'roles:manage'
  | 'system:config';

/** A single permission grant */
export interface Permission {
  resource: PermissionResource;
  action: PermissionAction;
}

/** Permission matrix by role */
export const PERMISSION_MATRIX: Record<RoleId, PermissionResource[]> = {
  trainee: ['product:basic', 'training:read', 'safety:basic'],
  associate: ['product:basic', 'inventory:read', 'safety:basic', 'policy:read', 'training:read'],
  senior_associate: [
    'product:basic',
    'product:pricing',
    'inventory:read',
    'safety:basic',
    'safety:advanced',
    'policy:read',
    'training:read',
  ],
  department_manager: [
    'product:basic',
    'product:pricing',
    'inventory:read',
    'inventory:modify',
    'safety:basic',
    'safety:advanced',
    'policy:read',
    'training:read',
    'training:manage',
    'analytics:store',
    'users:read',
  ],
  store_manager: [
    'product:basic',
    'product:pricing',
    'product:cost_analysis',
    'inventory:read',
    'inventory:modify',
    'inventory:costs',
    'safety:basic',
    'safety:advanced',
    'safety:critical',
    'policy:read',
    'training:read',
    'training:manage',
    'analytics:store',
    'users:read',
    'users:manage',
  ],
  regional_manager: [
    'product:basic',
    'product:pricing',
    'product:cost_analysis',
    'inventory:read',
    'inventory:modify',
    'inventory:costs',
    'safety:basic',
    'safety:advanced',
    'safety:critical',
    'policy:read',
    'training:read',
    'training:manage',
    'analytics:store',
    'analytics:region',
    'users:read',
    'users:manage',
    'roles:manage',
  ],
  system_admin: [
    'product:basic',
    'product:pricing',
    'product:cost_analysis',
    'inventory:read',
    'inventory:modify',
    'inventory:costs',
    'safety:basic',
    'safety:advanced',
    'safety:critical',
    'policy:read',
    'training:read',
    'training:manage',
    'analytics:store',
    'analytics:region',
    'analytics:system',
    'users:read',
    'users:manage',
    'roles:manage',
    'system:config',
  ],
};

// ─── Rate Limiting by Role ────────────────────────────────────────────────────

/** Requests per minute allowed per role */
export const RATE_LIMIT_BY_ROLE: Record<RoleId, number> = {
  trainee: 20,
  associate: 40,
  senior_associate: 60,
  department_manager: 80,
  store_manager: 100,
  regional_manager: 150,
  system_admin: 500,
};
