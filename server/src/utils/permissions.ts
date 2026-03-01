export const Permissions = {
  ADMINISTRATOR:    1 << 0,   // 1
  MANAGE_SERVER:    1 << 1,   // 2
  MANAGE_CHANNELS:  1 << 2,   // 4
  MANAGE_ROLES:     1 << 3,   // 8
  KICK_MEMBERS:     1 << 4,   // 16
  BAN_MEMBERS:      1 << 5,   // 32
  MANAGE_MESSAGES:  1 << 6,   // 64
  SEND_MESSAGES:    1 << 7,   // 128
  READ_MESSAGES:    1 << 8,   // 256
  ATTACH_FILES:     1 << 9,   // 512
  ADD_REACTIONS:    1 << 10,  // 1024
  MUTE_MEMBERS:     1 << 11,  // 2048
} as const;

export const DEFAULT_EVERYONE_PERMS =
  Permissions.SEND_MESSAGES |
  Permissions.READ_MESSAGES |
  Permissions.ATTACH_FILES |
  Permissions.ADD_REACTIONS;

export const ALL_PERMISSIONS = Object.values(Permissions).reduce((a, b) => a | b, 0);

export function hasPermission(userPerms: number, perm: number): boolean {
  if (userPerms & Permissions.ADMINISTRATOR) return true;
  return (userPerms & perm) === perm;
}

export function computeMemberPermissions(
  memberRoles: { permissions: number; position: number }[],
  channelOverrides?: { roleId: string; allow: number; deny: number }[],
  memberRoleIds?: string[]
): number {
  let perms = 0;
  for (const role of memberRoles) {
    perms |= role.permissions;
  }

  if (perms & Permissions.ADMINISTRATOR) return ALL_PERMISSIONS;

  if (channelOverrides && memberRoleIds) {
    for (const override of channelOverrides) {
      if (memberRoleIds.includes(override.roleId)) {
        perms &= ~override.deny;
        perms |= override.allow;
      }
    }
  }

  return perms;
}
