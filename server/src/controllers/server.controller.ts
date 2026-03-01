import { Request, Response } from 'express';
import { Server } from '../models/Server';
import { Category } from '../models/Category';
import { Channel } from '../models/Channel';
import { User } from '../models/User';
import { Ban } from '../models/Ban';
import { initDefaultRole } from './role.controller';
import crypto from 'crypto';
import {
  createServerSchema,
  updateServerSchema,
  createCategorySchema,
  updateCategorySchema,
  createChannelSchema,
  updateChannelSchema,
} from '../validators/server.validator';
import { SERVER_TEMPLATES } from '../config/templates';

// ============ SERVER ============

export async function getTemplates(req: Request, res: Response): Promise<void> {
  try {
    res.json({ templates: SERVER_TEMPLATES });
  } catch (error) {
    console.error('Get templates error:', error);
    res.status(500).json({ error: 'Failed to get templates' });
  }
}

export async function createServer(req: Request, res: Response): Promise<void> {
  const result = createServerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const userId = req.user!.userId;
  const templateId = (req.body.templateId as string) || 'default';
  const template = SERVER_TEMPLATES.find((t) => t.id === templateId) || SERVER_TEMPLATES[0];

  try {
    const server = await Server.create({
      name: result.data.name,
      ownerId: userId,
      members: [{ userId, roles: [], joinedAt: new Date(), mutedUntil: null }],
    });

    const defaultRoleId = await initDefaultRole(String(server._id));
    server.roles.push(defaultRoleId as any);
    server.members[0].roles.push(defaultRoleId as any);
    await server.save();

    for (let catPos = 0; catPos < template.categories.length; catPos++) {
      const tCat = template.categories[catPos];
      const category = await Category.create({
        name: tCat.name,
        serverId: server._id,
        position: catPos,
      });

      for (let chPos = 0; chPos < tCat.channels.length; chPos++) {
        const tCh = tCat.channels[chPos];
        const channel = await Channel.create({
          name: tCh.name,
          type: tCh.type,
          serverId: server._id,
          categoryId: category._id,
          position: chPos,
        });
        category.channels.push(channel._id as any);
        server.channels.push(channel._id as any);
      }
      await category.save();
      server.categories.push(category._id as any);
    }

    await server.save();

    await User.findByIdAndUpdate(userId, { $push: { servers: server._id } });

    res.status(201).json({ server });
  } catch (error) {
    console.error('Create server error:', error);
    res.status(500).json({ error: 'Failed to create server' });
  }
}

export async function getServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId)
      .populate('categories')
      .populate('channels');

    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    res.json({ server });
  } catch (error) {
    console.error('Get server error:', error);
    res.status(500).json({ error: 'Failed to get server' });
  }
}

export async function updateServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  const result = updateServerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can update settings' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (result.data.name !== undefined) updates.name = result.data.name;
    if (result.data.description !== undefined) updates.description = result.data.description;
    if (result.data.icon !== undefined) updates.icon = result.data.icon;
    if (result.data.banner !== undefined) updates.banner = result.data.banner;

    const updated = await Server.findByIdAndUpdate(serverId, updates, { returnDocument: 'after' });
    res.json({ server: updated });
  } catch (error) {
    console.error('Update server error:', error);
    res.status(500).json({ error: 'Failed to update server' });
  }
}

export async function regenerateInviteCode(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can regenerate invite link' });
      return;
    }

    const newCode = crypto.randomBytes(4).toString('hex');
    server.inviteCode = newCode;
    await server.save();

    res.json({ server });
  } catch (error) {
    console.error('Regenerate invite error:', error);
    res.status(500).json({ error: 'Failed to regenerate invite link' });
  }
}

export async function deleteServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can delete the server' });
      return;
    }

    // Xoá tất cả channels, categories liên quan
    await Channel.deleteMany({ serverId });
    await Category.deleteMany({ serverId });

    // Xoá server khỏi danh sách của tất cả members
    const memberIds = server.members.map((m) => m.userId);
    await User.updateMany(
      { _id: { $in: memberIds } },
      { $pull: { servers: server._id } }
    );

    await Server.findByIdAndDelete(serverId);
    res.json({ message: 'Server deleted successfully' });
  } catch (error) {
    console.error('Delete server error:', error);
    res.status(500).json({ error: 'Failed to delete server' });
  }
}

export async function joinServerByInvite(req: Request, res: Response): Promise<void> {
  const { inviteCode } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findOne({ inviteCode });
    if (!server) {
      res.status(404).json({ error: 'Invalid invite code' });
      return;
    }

    const banned = await Ban.findOne({ serverId: server._id, userId });
    if (banned) {
      res.status(403).json({ error: 'You are banned from this server' });
      return;
    }

    const alreadyMember = server.members.some((m) => m.userId.toString() === userId);
    if (alreadyMember) {
      res.json({ server, alreadyMember: true });
      return;
    }

    server.members.push({ userId: userId as any, roles: [], joinedAt: new Date(), nickname: '', mutedUntil: null });
    await server.save();

    await User.findByIdAndUpdate(userId, { $push: { servers: server._id } });

    res.json({ server, alreadyMember: false });
  } catch (error) {
    console.error('Join server error:', error);
    res.status(500).json({ error: 'Failed to join server' });
  }
}

export async function leaveServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    if (server.ownerId.toString() === userId) {
      res.status(400).json({ error: 'Server owner cannot leave. Transfer ownership or delete the server.' });
      return;
    }

    await Server.findByIdAndUpdate(serverId, {
      $pull: { members: { userId } },
    });
    await User.findByIdAndUpdate(userId, { $pull: { servers: serverId } });

    res.json({ message: 'Left the server' });
  } catch (error) {
    console.error('Leave server error:', error);
    res.status(500).json({ error: 'Failed to leave server' });
  }
}

export async function getServerMembers(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;
  const search = (req.query.search as string)?.trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 200, 1), 500);
  const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const memberIds = server.members.map((m) => m.userId);
    const baseMatch = { _id: { $in: memberIds } };
    const searchMatch = search
      ? {
          $or: [
            { displayName: { $regex: search, $options: 'i' } },
            { username: { $regex: search, $options: 'i' } },
          ],
        }
      : {};
    const match = search ? { $and: [baseMatch, searchMatch] } : baseMatch;

    const searchLimit = search ? 100 : limit;
    const users = await User.find(match)
      .select('username displayName avatar banner status activityStatus')
      .skip(offset)
      .limit(searchLimit)
      .lean();

    const members = users.map((u) => {
      const obj = u as { _id: unknown; status?: string };
      if (String(obj._id) !== userId && obj.status === 'invisible') {
        return { ...obj, status: 'offline' };
      }
      return obj;
    });

    const total = search
      ? await User.countDocuments({
          _id: { $in: memberIds },
          $or: [
            { displayName: { $regex: search, $options: 'i' } },
            { username: { $regex: search, $options: 'i' } },
          ],
        })
      : memberIds.length;

    res.json({ members, total, hasMore: offset + members.length < total });
  } catch (error) {
    console.error('Get members error:', error);
    res.status(500).json({ error: 'Failed to get members' });
  }
}

export async function getUserServers(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  try {
    const user = await User.findById(userId).populate('servers');
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ servers: user.servers });
  } catch (error) {
    console.error('Get user servers error:', error);
    res.status(500).json({ error: 'Failed to get servers' });
  }
}

// ============ CATEGORY ============

export async function createCategory(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  const result = createCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can create categories' });
      return;
    }

    const position = server.categories.length;
    const category = await Category.create({
      name: result.data.name,
      serverId,
      position,
    });

    server.categories.push(category._id as any);
    await server.save();

    res.status(201).json({ category });
  } catch (error) {
    console.error('Create category error:', error);
    res.status(500).json({ error: 'Failed to create category' });
  }
}

export async function updateCategory(req: Request, res: Response): Promise<void> {
  const { categoryId } = req.params;
  const userId = req.user!.userId;

  const result = updateCategorySchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const category = await Category.findById(categoryId);
    if (!category) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }

    const server = await Server.findById(category.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can update categories' });
      return;
    }

    category.name = result.data.name;
    await category.save();

    res.json({ category });
  } catch (error) {
    console.error('Update category error:', error);
    res.status(500).json({ error: 'Failed to update category' });
  }
}

export async function deleteCategory(req: Request, res: Response): Promise<void> {
  const { categoryId } = req.params;
  const userId = req.user!.userId;

  try {
    const category = await Category.findById(categoryId);
    if (!category) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }

    const server = await Server.findById(category.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can delete categories' });
      return;
    }

    // Channels trong category chuyển về không có category
    await Channel.updateMany({ categoryId }, { categoryId: null });

    await Server.findByIdAndUpdate(category.serverId, {
      $pull: { categories: categoryId },
    });
    await Category.findByIdAndDelete(categoryId);

    res.json({ message: 'Category deleted' });
  } catch (error) {
    console.error('Delete category error:', error);
    res.status(500).json({ error: 'Failed to delete category' });
  }
}

// ============ CHANNEL ============

export async function createChannel(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  const result = createChannelSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can create channels' });
      return;
    }

    const { name, type, categoryId } = result.data;

    // Validate categoryId nếu có
    if (categoryId) {
      const category = await Category.findById(categoryId);
      if (!category || category.serverId.toString() !== serverId) {
        res.status(400).json({ error: 'Invalid category' });
        return;
      }
    }

    const channel = await Channel.create({
      name,
      type,
      serverId,
      categoryId: categoryId || null,
      position: server.channels.length,
    });

    server.channels.push(channel._id as any);
    await server.save();

    if (categoryId) {
      await Category.findByIdAndUpdate(categoryId, {
        $push: { channels: channel._id },
      });
    }

    res.status(201).json({ channel });
  } catch (error) {
    console.error('Create channel error:', error);
    res.status(500).json({ error: 'Failed to create channel' });
  }
}

export async function updateChannel(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  const result = updateChannelSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can update channels' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (result.data.name !== undefined) updates.name = result.data.name;
    if (result.data.topic !== undefined) updates.topic = result.data.topic;

    const updated = await Channel.findByIdAndUpdate(channelId, updates, { returnDocument: 'after' });
    res.json({ channel: updated });
  } catch (error) {
    console.error('Update channel error:', error);
    res.status(500).json({ error: 'Failed to update channel' });
  }
}

export async function deleteChannel(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server || server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can delete channels' });
      return;
    }

    // Xoá khỏi server và category
    await Server.findByIdAndUpdate(channel.serverId, {
      $pull: { channels: channelId },
    });
    if (channel.categoryId) {
      await Category.findByIdAndUpdate(channel.categoryId, {
        $pull: { channels: channelId },
      });
    }

    await Channel.findByIdAndDelete(channelId);
    res.json({ message: 'Channel deleted' });
  } catch (error) {
    console.error('Delete channel error:', error);
    res.status(500).json({ error: 'Failed to delete channel' });
  }
}

export async function getServerChannels(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const categories = await Category.find({ serverId }).sort('position').populate('channels');
    const uncategorized = await Channel.find({ serverId, categoryId: null }).sort('position');

    res.json({ categories, uncategorized });
  } catch (error) {
    console.error('Get channels error:', error);
    res.status(500).json({ error: 'Failed to get channels' });
  }
}
