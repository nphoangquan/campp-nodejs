import { Request, Response } from 'express';
import { Message } from '../models/Message';
import { Channel } from '../models/Channel';
import { Server } from '../models/Server';
import { ReadState } from '../models/ReadState';
import { sendMessageSchema, editMessageSchema } from '../validators/server.validator';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';

export async function getMessages(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
  const before = req.query.before as string | undefined;

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to read messages in this channel' });
      return;
    }

    const query: Record<string, unknown> = { channelId };
    if (before) {
      query.createdAt = { $lt: new Date(before) };
    }

    const messages = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      });

    res.json({ messages: messages.reverse() });
  } catch (error) {
    console.error('Get messages error:', error);
    res.status(500).json({ error: 'Failed to get messages' });
  }
}

export async function sendMessage(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  const result = sendMessageSchema.safeParse(req.body);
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
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to send messages in this channel' });
      return;
    }

    const messageData: Record<string, unknown> = {
      content: result.data.content,
      authorId: userId,
      channelId,
      serverId: channel.serverId,
      type: 'default',
    };

    if (result.data.replyTo) {
      const replyMsg = await Message.findById(result.data.replyTo);
      if (replyMsg && replyMsg.channelId.toString() === channelId) {
        messageData.type = 'reply';
        messageData.replyTo = result.data.replyTo;
      }
    }

    if (result.data.attachments && result.data.attachments.length > 0) {
      messageData.attachments = result.data.attachments;
    }

    const message = await Message.create(messageData);
    const populated = await Message.findById(message._id)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      });

    res.status(201).json({ message: populated });
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
}

export async function editMessage(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;

  const result = editMessageSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (message.authorId.toString() !== userId) {
      res.status(403).json({ error: 'You can only edit your own messages' });
      return;
    }

    const channel = await Channel.findById(message.channelId);
    const server = await Server.findById(message.serverId);
    if (channel && server) {
      const perms = await getMemberChannelPermissions(userId, channel, server);
      if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
        res.status(403).json({ error: 'You do not have permission to send messages in this channel' });
        return;
      }
    }

    message.content = result.data.content;
    message.editedAt = new Date();
    await message.save();

    const populated = await Message.findById(messageId)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      });

    res.json({ message: populated });
  } catch (error) {
    console.error('Edit message error:', error);
    res.status(500).json({ error: 'Failed to edit message' });
  }
}

export async function deleteMessage(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const server = await Server.findById(message.serverId);
    const channel = await Channel.findById(message.channelId);
    const isAuthor = message.authorId.toString() === userId;

    if (!isAuthor && server && channel) {
      const perms = await getMemberChannelPermissions(userId, channel, server);
      if (!hasChannelPermission(perms, Permissions.MANAGE_MESSAGES)) {
        res.status(403).json({ error: 'You do not have permission to delete this message' });
        return;
      }
    } else if (!isAuthor) {
      res.status(403).json({ error: 'You do not have permission to delete this message' });
      return;
    }

    message.deleted = true;
    message.content = '';
    await message.save();

    res.json({ message: { _id: messageId, deleted: true, channelId: message.channelId } });
  } catch (error) {
    console.error('Delete message error:', error);
    res.status(500).json({ error: 'Failed to delete message' });
  }
}

// === Reactions ===

export async function toggleReaction(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const { emoji } = req.body;
  const userId = req.user!.userId;

  if (!emoji || typeof emoji !== 'string') {
    res.status(400).json({ error: 'Emoji is required' });
    return;
  }

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const channel = await Channel.findById(message.channelId);
    const server = await Server.findById(message.serverId);
    if (channel && server) {
      const perms = await getMemberChannelPermissions(userId, channel, server);
      if (!hasChannelPermission(perms, Permissions.ADD_REACTIONS)) {
        res.status(403).json({ error: 'You do not have permission to add reactions in this channel' });
        return;
      }
    }

    const existingReaction = message.reactions.find((r) => r.emoji === emoji);

    if (existingReaction) {
      const userIndex = existingReaction.users.findIndex((u) => u.toString() === userId);
      if (userIndex >= 0) {
        existingReaction.users.splice(userIndex, 1);
        if (existingReaction.users.length === 0) {
          message.reactions = message.reactions.filter((r) => r.emoji !== emoji);
        }
      } else {
        existingReaction.users.push(userId as any);
      }
    } else {
      message.reactions.push({ emoji, users: [userId as any] });
    }

    await message.save();

    res.json({ reactions: message.reactions, channelId: message.channelId });
  } catch (error) {
    console.error('Toggle reaction error:', error);
    res.status(500).json({ error: 'Failed to toggle reaction' });
  }
}

// === Pin ===

export async function togglePin(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const server = await Server.findById(message.serverId);
    const channel = await Channel.findById(message.channelId);
    if (!server || !channel) {
      res.status(404).json({ error: 'Server or channel not found' });
      return;
    }
    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.MANAGE_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to pin messages in this channel' });
      return;
    }

    message.pinned = !message.pinned;
    await message.save();

    const populated = await Message.findById(messageId)
      .populate('authorId', 'username displayName avatar banner status');

    res.json({ message: populated });
  } catch (error) {
    console.error('Toggle pin error:', error);
    res.status(500).json({ error: 'Failed to toggle pin' });
  }
}

export async function getPinnedMessages(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to read messages in this channel' });
      return;
    }

    const pinned = await Message.find({ channelId, pinned: true, deleted: false })
      .sort({ createdAt: -1 })
      .populate('authorId', 'username displayName avatar banner status');

    res.json({ messages: pinned });
  } catch (error) {
    console.error('Get pinned error:', error);
    res.status(500).json({ error: 'Failed to get pinned messages' });
  }
}

// === Search ===

export async function searchMessages(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;
  const query = req.query.q as string;
  const channelId = req.query.channelId as string | undefined;
  const limit = Math.min(parseInt(req.query.limit as string) || 25, 50);

  if (!query || query.trim().length === 0) {
    res.status(400).json({ error: 'Search query is required' });
    return;
  }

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

    const filter: Record<string, unknown> = {
      serverId,
      deleted: false,
      content: { $regex: query.trim(), $options: 'i' },
    };
    if (channelId) {
      filter.channelId = channelId;
    }

    const messages = await Message.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('authorId', 'username displayName avatar banner status')
      .populate('channelId', 'name');

    res.json({ messages, query: query.trim() });
  } catch (error) {
    console.error('Search messages error:', error);
    res.status(500).json({ error: 'Failed to search messages' });
  }
}

// === Read State / Unread ===

export async function markChannelRead(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to read this channel' });
      return;
    }

    const lastReadAt = new Date();
    await ReadState.findOneAndUpdate(
      { userId, channelId },
      { lastReadAt },
      { upsert: true, returnDocument: 'after' }
    );

    res.json({ lastReadAt });
  } catch (error) {
    console.error('Mark channel read error:', error);
    res.status(500).json({ error: 'Failed to mark channel read' });
  }
}

export async function getUnreadCounts(req: Request, res: Response): Promise<void> {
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

    const channelIds = server.channels.map((c) => c.toString());
    const readStates = await ReadState.find({ userId, channelId: { $in: channelIds } });
    const lastReadMap = new Map<string, Date>();
    for (const rs of readStates) {
      lastReadMap.set(rs.channelId.toString(), rs.lastReadAt);
    }

    const unreadCounts: Record<string, number> = {};
    for (const chId of channelIds) {
      const lastRead = lastReadMap.get(chId);
      const count = await Message.countDocuments({
        channelId: chId,
        deleted: false,
        ...(lastRead ? { createdAt: { $gt: lastRead } } : {}),
      });
      if (count > 0) unreadCounts[chId] = count;
    }

    res.json({ unreadCounts });
  } catch (error) {
    console.error('Get unread counts error:', error);
    res.status(500).json({ error: 'Failed to get unread counts' });
  }
}
