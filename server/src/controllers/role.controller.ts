import { Request, Response } from 'express';
import { Server } from '../models/Server';
import { Role } from '../models/Role';
import { AuditLog } from '../models/AuditLog';
import { DEFAULT_EVERYONE_PERMS } from '../utils/permissions';

export async function getRoles(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) { res.status(404).json({ error: 'Server not found' }); return; }

    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) { res.status(403).json({ error: 'Not a member' }); return; }

    const roles = await Role.find({ serverId }).sort('position');
    res.json({ roles });
  } catch (error) {
    console.error('Get roles error:', error);
    res.status(500).json({ error: 'Failed to get roles' });
  }
}

export async function createRole(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;
  const { name, color, permissions } = req.body;

  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    res.status(400).json({ error: 'Role name is required' }); return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) { res.status(404).json({ error: 'Server not found' }); return; }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can create roles' }); return;
    }

    const roleCount = await Role.countDocuments({ serverId });

    const role = await Role.create({
      name: name.trim(),
      color: color || '#99AAB5',
      permissions: typeof permissions === 'number' ? permissions : 0,
      position: roleCount,
      serverId,
    });

    server.roles.push(role._id as any);
    await server.save();

    await AuditLog.create({
      serverId, action: 'ROLE_CREATE', moderatorId: userId, targetId: userId,
      metadata: { roleName: role.name },
    });

    res.status(201).json({ role });
  } catch (error) {
    console.error('Create role error:', error);
    res.status(500).json({ error: 'Failed to create role' });
  }
}

export async function updateRole(req: Request, res: Response): Promise<void> {
  const { roleId } = req.params;
  const userId = req.user!.userId;
  const { name, color, permissions } = req.body;

  try {
    const role = await Role.findById(roleId);
    if (!role) { res.status(404).json({ error: 'Role not found' }); return; }

    const server = await Server.findById(role.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can update roles' }); return;
    }

    if (name !== undefined) role.name = name.trim();
    if (color !== undefined) role.color = color;
    if (permissions !== undefined) role.permissions = permissions;
    await role.save();

    await AuditLog.create({
      serverId: role.serverId, action: 'ROLE_UPDATE', moderatorId: userId, targetId: userId,
      metadata: { roleName: role.name },
    });

    res.json({ role });
  } catch (error) {
    console.error('Update role error:', error);
    res.status(500).json({ error: 'Failed to update role' });
  }
}

export async function deleteRole(req: Request, res: Response): Promise<void> {
  const { roleId } = req.params;
  const userId = req.user!.userId;

  try {
    const role = await Role.findById(roleId);
    if (!role) { res.status(404).json({ error: 'Role not found' }); return; }
    if (role.isDefault) { res.status(400).json({ error: 'Cannot delete the default role' }); return; }

    const server = await Server.findById(role.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can delete roles' }); return;
    }

    // Remove role from all members
    for (const member of server.members) {
      member.roles = member.roles.filter((r) => r.toString() !== roleId);
    }
    server.roles = server.roles.filter((r) => r.toString() !== roleId);
    await server.save();

    await AuditLog.create({
      serverId: role.serverId, action: 'ROLE_DELETE', moderatorId: userId, targetId: userId,
      metadata: { roleName: role.name },
    });

    await Role.findByIdAndDelete(roleId);
    res.json({ message: 'Role deleted' });
  } catch (error) {
    console.error('Delete role error:', error);
    res.status(500).json({ error: 'Failed to delete role' });
  }
}

export async function assignRole(req: Request, res: Response): Promise<void> {
  const { serverId, memberId, roleId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) { res.status(404).json({ error: 'Server not found' }); return; }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can assign roles' }); return;
    }

    const role = await Role.findById(roleId);
    if (!role || role.serverId.toString() !== serverId) {
      res.status(404).json({ error: 'Role not found' }); return;
    }

    const member = server.members.find((m) => m.userId.toString() === memberId);
    if (!member) { res.status(404).json({ error: 'Member not found' }); return; }

    const hasRole = member.roles.some((r) => r.toString() === roleId);
    if (hasRole) { res.json({ message: 'Role already assigned' }); return; }

    member.roles.push(roleId as any);
    await server.save();

    await AuditLog.create({
      serverId, action: 'ROLE_ASSIGN', moderatorId: userId, targetId: memberId,
      metadata: { roleName: role.name },
    });

    res.json({ message: 'Role assigned' });
  } catch (error) {
    console.error('Assign role error:', error);
    res.status(500).json({ error: 'Failed to assign role' });
  }
}

export async function removeRole(req: Request, res: Response): Promise<void> {
  const { serverId, memberId, roleId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) { res.status(404).json({ error: 'Server not found' }); return; }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can remove roles' }); return;
    }

    const member = server.members.find((m) => m.userId.toString() === memberId);
    if (!member) { res.status(404).json({ error: 'Member not found' }); return; }

    member.roles = member.roles.filter((r) => r.toString() !== roleId);
    await server.save();

    const role = await Role.findById(roleId);
    await AuditLog.create({
      serverId, action: 'ROLE_REMOVE', moderatorId: userId, targetId: memberId,
      metadata: { roleName: role?.name || 'Unknown' },
    });

    res.json({ message: 'Role removed' });
  } catch (error) {
    console.error('Remove role error:', error);
    res.status(500).json({ error: 'Failed to remove role' });
  }
}

export async function initDefaultRole(serverId: string): Promise<string> {
  const role = await Role.create({
    name: '@everyone',
    permissions: DEFAULT_EVERYONE_PERMS,
    position: 0,
    serverId,
    isDefault: true,
  });
  return String(role._id);
}
