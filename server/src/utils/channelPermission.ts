import { Role } from '../models/Role';
import { ALL_PERMISSIONS, computeMemberPermissions, Permissions } from './permissions';
import type { IChannel } from '../models/Channel';
import type { IServer } from '../models/Server';

/**
 * Compute effective permissions for a user in a channel.
 * Owner always gets full access. Otherwise uses role permissions + channel overrides.
 */
export async function getMemberChannelPermissions(
  userId: string,
  channel: IChannel,
  server: IServer
): Promise<number> {
  if (server.ownerId.toString() === userId) {
    return ALL_PERMISSIONS;
  }

  const member = server.members.find((m) => m.userId.toString() === userId);
  if (!member) return 0;

  // @everyone applies to all members; add member's roles
  const defaultRole = await Role.findOne({ serverId: server._id, isDefault: true });
  const memberRoleIds = [...new Set(member.roles.map((r) => r.toString()))];
  if (defaultRole && !memberRoleIds.includes(defaultRole._id.toString())) {
    memberRoleIds.push(defaultRole._id.toString());
  }

  const roles = await Role.find({ _id: { $in: memberRoleIds } });
  const memberRoles = roles.map((r) => ({ permissions: r.permissions, position: r.position }));

  return computeMemberPermissions(
    memberRoles,
    channel.permissionOverrides?.map((o) => ({
      roleId: o.roleId.toString(),
      allow: o.allow,
      deny: o.deny,
    })),
    memberRoleIds
  );
}

export function hasChannelPermission(perms: number, perm: number): boolean {
  if (perms & Permissions.ADMINISTRATOR) return true;
  return (perms & perm) === perm;
}
