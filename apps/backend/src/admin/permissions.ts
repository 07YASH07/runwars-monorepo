/**
 * Admin roles and permissions. The server is the only source of truth: roles
 * are read from the database on every admin request and checked against this
 * table. Nothing the browser sends can grant a permission.
 */
export const ADMIN_ROLES = ['super_admin', 'admin', 'moderator', 'support', 'analyst'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ACCOUNT_STATUSES = ['active', 'suspended', 'banned'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const PERMISSIONS = [
  'dashboard.read', // headline numbers, system status
  'analytics.read', // aggregate charts
  'location.read', // raw GPS points from players' private routes (heatmap)
  'users.read', // list and inspect accounts (public profile data)
  'users.read_private', // see email addresses
  'users.edit', // edit profile fields of an account
  'users.status', // suspend, ban, reactivate
  'users.delete', // permanently delete an account
  'roles.manage', // grant or remove admin roles
  'content.moderate', // remove posts and comments (Phase 7)
  'territories.manage', // remove a single zone
  'territories.reset', // wipe every zone
  'runs.review', // review flagged activities, approve or reject them
  'battles.read', // battle history and disputes
  'battles.resolve', // uphold or overturn a disputed battle
  'seasons.manage', // create, edit and finalize seasons
  'announcements.manage',
  'push.send',
  'audit.read',
  'system.health',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  admin: [
    'dashboard.read', 'analytics.read', 'location.read', 'users.read', 'users.read_private', 'users.edit',
    'users.status', 'content.moderate', 'territories.manage', 'announcements.manage', 'push.send', 'audit.read',
    'system.health', 'runs.review', 'battles.read', 'battles.resolve', 'seasons.manage',
  ],
  moderator: [
    'dashboard.read', 'users.read', 'users.status', 'content.moderate', 'territories.manage',
    'runs.review', 'battles.read', 'battles.resolve',
  ],
  support: ['dashboard.read', 'users.read', 'users.read_private', 'users.edit', 'battles.read'],
  analyst: ['dashboard.read', 'analytics.read'],
};

/** Higher rank can act on lower rank only. Players without a role are rank 0. */
const RANK: Record<AdminRole, number> = { super_admin: 5, admin: 4, moderator: 3, support: 2, analyst: 1 };

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  moderator: 'Moderator',
  support: 'Support Agent',
  analyst: 'Analyst',
};

export function isAdminRole(v: unknown): v is AdminRole {
  return typeof v === 'string' && (ADMIN_ROLES as readonly string[]).includes(v);
}

export function isAccountStatus(v: unknown): v is AccountStatus {
  return typeof v === 'string' && (ACCOUNT_STATUSES as readonly string[]).includes(v);
}

export function permissionsFor(role: AdminRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: AdminRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function rankOf(role: string | null | undefined): number {
  return isAdminRole(role) ? RANK[role] : 0;
}

/** May an admin with `actorRole` act on an account whose role is `targetRole`? */
export function outranks(actorRole: AdminRole, targetRole: string | null | undefined): boolean {
  return rankOf(actorRole) > rankOf(targetRole);
}
