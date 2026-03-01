import { Server, Socket } from 'socket.io';
import { verifyAccessToken } from '../utils/jwt';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import { User } from '../models/User';
import { Message } from '../models/Message';
import { Server as ServerModel } from '../models/Server';
import { Channel } from '../models/Channel';
import { Conversation } from '../models/Conversation';
import { DirectMessage } from '../models/DirectMessage';
import { resolveMentions, createMentionNotifications } from '../services/notification.service';

interface AuthenticatedSocket extends Socket {
  userId: string;
  email: string;
}

// In-memory voice state: channelId -> Set of { socketId, userId, muted, deafened }
interface VoiceUser {
  socketId: string;
  userId: string;
  muted: boolean;
  deafened: boolean;
}
const voiceChannels = new Map<string, VoiceUser[]>();

// Rate limit: 5 messages per 5 seconds per user
const MESSAGE_RATE_LIMIT = 5;
const MESSAGE_RATE_WINDOW_MS = 5000;
const messageRateMap = new Map<string, { count: number; resetAt: number }>();

function checkMessageRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = messageRateMap.get(userId);
  if (!entry) {
    messageRateMap.set(userId, { count: 1, resetAt: now + MESSAGE_RATE_WINDOW_MS });
    return true;
  }
  if (now >= entry.resetAt) {
    messageRateMap.set(userId, { count: 1, resetAt: now + MESSAGE_RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  if (entry.count > MESSAGE_RATE_LIMIT) {
    return false;
  }
  return true;
}

function getVoiceUsers(channelId: string): VoiceUser[] {
  return voiceChannels.get(channelId) || [];
}

function addVoiceUser(channelId: string, user: VoiceUser): void {
  if (!voiceChannels.has(channelId)) voiceChannels.set(channelId, []);
  const users = voiceChannels.get(channelId)!;
  if (!users.some((u) => u.userId === user.userId)) {
    users.push(user);
  }
}

function removeVoiceUser(channelId: string, usrId: string): void {
  const users = voiceChannels.get(channelId);
  if (!users) return;
  const filtered = users.filter((u) => u.userId !== usrId);
  if (filtered.length === 0) voiceChannels.delete(channelId);
  else voiceChannels.set(channelId, filtered);
}

function findUserVoiceChannel(usrId: string): string | null {
  for (const [channelId, users] of voiceChannels) {
    if (users.some((u) => u.userId === usrId)) return channelId;
  }
  return null;
}

export function getVoiceChannelUsers(): Map<string, VoiceUser[]> {
  return voiceChannels;
}

let ioInstance: Server | null = null;

export function getIO(): Server | null {
  return ioInstance;
}

export function emitToUser(userId: string, event: string, data: unknown): void {
  ioInstance?.to(`user:${userId}`).emit(event, data);
}

export function initSocket(io: Server): void {
  ioInstance = io;
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token as string;
      if (!token) {
        return next(new Error('Authentication token required'));
      }
      const payload = verifyAccessToken(token);
      (socket as AuthenticatedSocket).userId = payload.userId;
      (socket as AuthenticatedSocket).email = payload.email;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const authSocket = socket as AuthenticatedSocket;
    const { userId } = authSocket;

    const user = await User.findById(userId).catch(() => null);
    const isInvisible = user?.invisibleMode === true;

    if (isInvisible) {
      await User.findByIdAndUpdate(userId, { status: 'invisible' }).catch(() => null);
      socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
      socket.emit('initialStatus', { status: 'invisible' });
    } else {
      await User.findByIdAndUpdate(userId, { status: 'online' }).catch(() => null);
      io.emit('userStatusChanged', { userId, status: 'online' });
      socket.emit('initialStatus', { status: 'online' });
    }

    socket.join(`user:${userId}`);
    if (user?.servers) {
      for (const serverId of user.servers) {
        socket.join(`server:${serverId}`);
      }
    }

    // === Server events ===

    socket.on('joinServer', (serverId: string) => {
      socket.join(`server:${serverId}`);
    });

    socket.on('leaveServer', (serverId: string) => {
      socket.leave(`server:${serverId}`);
    });

    // === Channel events ===

    socket.on('joinChannel', (channelId: string) => {
      socket.join(`channel:${channelId}`);
    });

    socket.on('leaveChannel', (channelId: string) => {
      socket.leave(`channel:${channelId}`);
    });

    // === Messaging ===

    socket.on('sendMessage', async (data: {
      channelId: string;
      content: string;
      replyTo?: string;
      attachments?: { url: string; type: string; name: string; size: number; spoiler?: boolean }[];
    }, callback?: (res: { success: boolean; message?: unknown; error?: string }) => void) => {
      try {
        if (!checkMessageRateLimit(userId)) {
          callback?.({ success: false, error: 'Rate limit exceeded. Please slow down.' });
          return;
        }

        const channel = await Channel.findById(data.channelId);
        if (!channel) {
          callback?.({ success: false, error: 'Channel not found' });
          return;
        }

        const server = await ServerModel.findById(channel.serverId);
        if (!server) {
          callback?.({ success: false, error: 'Server not found' });
          return;
        }

        const isMember = server.members.some((m) => m.userId.toString() === userId);
        if (!isMember) {
          callback?.({ success: false, error: 'Not a member' });
          return;
        }

        const perms = await getMemberChannelPermissions(userId, channel, server);
        if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
          callback?.({ success: false, error: 'No permission to send in this channel' });
          return;
        }

        const hasContent = data.content && data.content.trim().length > 0;
        const hasAttachments = data.attachments && data.attachments.length > 0;
        if (!hasContent && !hasAttachments) {
          callback?.({ success: false, error: 'Message content or attachments required' });
          return;
        }
        if (hasContent && data.content!.length > 2000) {
          callback?.({ success: false, error: 'Message must not exceed 2000 characters' });
          return;
        }

        const content = (data.content?.trim() || '') as string;
        const { mentionIds, everyoneIds, hereIds } = await resolveMentions(content, channel.serverId, userId);
        const allMentions = [...mentionIds, ...everyoneIds, ...hereIds];

        const messageData: Record<string, unknown> = {
          content,
          authorId: userId,
          channelId: data.channelId,
          serverId: channel.serverId,
          type: 'default',
          mentions: allMentions,
        };

        if (data.replyTo) {
          const replyMsg = await Message.findById(data.replyTo);
          if (replyMsg && replyMsg.channelId.toString() === data.channelId) {
            messageData.type = 'reply';
            messageData.replyTo = data.replyTo;
          }
        }

        if (data.attachments && data.attachments.length > 0) {
          messageData.attachments = data.attachments;
        }

        const message = await Message.create(messageData);

        createMentionNotifications(
          message._id,
          message.channelId,
          message.serverId,
          userId,
          content
        ).catch((err) => console.error('createMentionNotifications error:', err));
        const populated = await Message.findById(message._id)
          .populate('authorId', 'username displayName avatar banner status')
          .populate({
            path: 'replyTo',
            select: 'content authorId deleted',
            populate: { path: 'authorId', select: 'username displayName' },
          });

        // Broadcast tới tất cả người trong channel
        io.to(`channel:${data.channelId}`).emit('messageReceived', populated);
        callback?.({ success: true, message: populated });
      } catch (error) {
        console.error('Socket sendMessage error:', error);
        callback?.({ success: false, error: 'Failed to send message' });
      }
    });

    socket.on('editMessage', async (data: {
      messageId: string;
      content: string;
    }, callback?: (res: { success: boolean; error?: string }) => void) => {
      try {
        const message = await Message.findById(data.messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }
        if (message.authorId.toString() !== userId) {
          callback?.({ success: false, error: 'Not authorized' });
          return;
        }

        const channel = await Channel.findById(message.channelId);
        const server = await ServerModel.findById(message.serverId);
        if (channel && server) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
            callback?.({ success: false, error: 'No permission to send in this channel' });
            return;
          }
        }

        if (!data.content || data.content.trim().length === 0 || data.content.length > 2000) {
          callback?.({ success: false, error: 'Invalid content' });
          return;
        }

        message.content = data.content.trim();
        message.editedAt = new Date();
        await message.save();

        const populated = await Message.findById(data.messageId)
          .populate('authorId', 'username displayName avatar banner status')
          .populate({
            path: 'replyTo',
            select: 'content authorId deleted',
            populate: { path: 'authorId', select: 'username displayName' },
          });

        io.to(`channel:${message.channelId}`).emit('messageUpdated', populated);
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket editMessage error:', error);
        callback?.({ success: false, error: 'Failed to edit message' });
      }
    });

    socket.on('deleteMessage', async (messageId: string,
      callback?: (res: { success: boolean; error?: string }) => void) => {
      try {
        const message = await Message.findById(messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }

        const server = await ServerModel.findById(message.serverId);
        const channel = await Channel.findById(message.channelId);
        const isAuthor = message.authorId.toString() === userId;

        if (!isAuthor && server && channel) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.MANAGE_MESSAGES)) {
            callback?.({ success: false, error: 'No permission to delete' });
            return;
          }
        } else if (!isAuthor) {
          callback?.({ success: false, error: 'Not authorized' });
          return;
        }

        message.deleted = true;
        message.content = '';
        await message.save();

        io.to(`channel:${message.channelId}`).emit('messageDeleted', {
          messageId,
          channelId: message.channelId,
        });
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket deleteMessage error:', error);
        callback?.({ success: false, error: 'Failed to delete message' });
      }
    });

    // === Reactions ===

    socket.on('toggleReaction', async (data: {
      messageId: string;
      emoji: string;
    }, callback?: (res: { success: boolean; error?: string }) => void) => {
      try {
        const message = await Message.findById(data.messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }

        const channel = await Channel.findById(message.channelId);
        const server = await ServerModel.findById(message.serverId);
        if (channel && server) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.ADD_REACTIONS)) {
            callback?.({ success: false, error: 'No permission to add reactions' });
            return;
          }
        }

        const existingReaction = message.reactions.find((r) => r.emoji === data.emoji);

        if (existingReaction) {
          const userIndex = existingReaction.users.findIndex((u) => u.toString() === userId);
          if (userIndex >= 0) {
            existingReaction.users.splice(userIndex, 1);
            if (existingReaction.users.length === 0) {
              message.reactions = message.reactions.filter((r) => r.emoji !== data.emoji);
            }
          } else {
            existingReaction.users.push(userId as any);
          }
        } else {
          message.reactions.push({ emoji: data.emoji, users: [userId as any] });
        }

        await message.save();

        io.to(`channel:${message.channelId}`).emit('reactionUpdated', {
          messageId: data.messageId,
          reactions: message.reactions,
        });
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket toggleReaction error:', error);
        callback?.({ success: false, error: 'Failed to toggle reaction' });
      }
    });

    // === Typing ===

    socket.on('typingStart', (channelId: string) => {
      socket.to(`channel:${channelId}`).emit('typingStart', {
        channelId,
        userId,
      });
    });

    // === DM ===

    socket.on('joinDM', (conversationId: string) => {
      socket.join(`dm:${conversationId}`);
    });

    socket.on('leaveDM', (conversationId: string) => {
      socket.leave(`dm:${conversationId}`);
    });

    socket.on('sendDM', async (data: {
      conversationId: string;
      content: string;
      attachments?: { url: string; type: string; name: string; size: number; spoiler?: boolean }[];
    }, callback?: (res: { success: boolean; message?: unknown; error?: string }) => void) => {
      try {
        if (!checkMessageRateLimit(userId)) {
          callback?.({ success: false, error: 'Rate limit exceeded. Please slow down.' });
          return;
        }

        const conversation = await Conversation.findById(data.conversationId);
        if (!conversation) {
          callback?.({ success: false, error: 'Conversation not found' });
          return;
        }

        const isParticipant = conversation.participants.some((p) => p.toString() === userId);
        if (!isParticipant) {
          callback?.({ success: false, error: 'Not a participant' });
          return;
        }

        const hasContent = data.content && data.content.trim().length > 0;
        const hasAttachments = data.attachments && data.attachments.length > 0;
        if (!hasContent && !hasAttachments) {
          callback?.({ success: false, error: 'Message content or attachments required' });
          return;
        }

        const messageData: Record<string, unknown> = {
          conversationId: data.conversationId,
          authorId: userId,
          content: data.content?.trim() || '',
        };

        if (hasAttachments) {
          messageData.attachments = data.attachments;
        }

        const message = await DirectMessage.create(messageData);
        conversation.lastMessage = message._id as any;
        await conversation.save();

        const populated = await DirectMessage.findById(message._id)
          .populate('authorId', 'username displayName avatar banner status');

        io.to(`dm:${data.conversationId}`).emit('dmReceived', populated);
        callback?.({ success: true, message: populated });
      } catch (error) {
        console.error('Socket sendDM error:', error);
        callback?.({ success: false, error: 'Failed to send DM' });
      }
    });

    socket.on('dmTypingStart', (conversationId: string) => {
      socket.to(`dm:${conversationId}`).emit('dmTypingStart', {
        conversationId,
        userId,
      });
    });

    // === Friend Requests (real-time notification) ===

    socket.on('friendRequestSent', (targetUserId: string) => {
      io.emit('friendRequestUpdate', { targetUserId, fromUserId: userId, type: 'sent' });
    });

    // === Voice ===

    socket.on('joinVoice', async (channelId: string, callback?: (res: { success: boolean; users?: VoiceUser[]; error?: string }) => void) => {
      try {
        const channel = await Channel.findById(channelId);
        if (!channel || channel.type !== 'voice') {
          callback?.({ success: false, error: 'Voice channel not found' });
          return;
        }

        const currentChannel = findUserVoiceChannel(userId);
        if (currentChannel && currentChannel !== channelId) {
          removeVoiceUser(currentChannel, userId);
          socket.leave(`voice:${currentChannel}`);
          io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
            channelId: currentChannel,
            users: getVoiceUsers(currentChannel),
          });
        }

        addVoiceUser(channelId, { socketId: socket.id, userId, muted: false, deafened: false });
        socket.join(`voice:${channelId}`);

        const users = getVoiceUsers(channelId);
        io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
          channelId,
          users,
        });

        callback?.({ success: true, users });
      } catch (error) {
        console.error('joinVoice error:', error);
        callback?.({ success: false, error: 'Failed to join voice' });
      }
    });

    socket.on('leaveVoice', async (callback?: (res: { success: boolean }) => void) => {
      const channelId = findUserVoiceChannel(userId);
      if (channelId) {
        removeVoiceUser(channelId, userId);
        socket.leave(`voice:${channelId}`);

        const channel = await Channel.findById(channelId).catch(() => null);
        if (channel) {
          io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
            channelId,
            users: getVoiceUsers(channelId),
          });
        }
      }
      callback?.({ success: true });
    });

    socket.on('voiceToggleMute', (muted: boolean) => {
      const channelId = findUserVoiceChannel(userId);
      if (!channelId) return;
      const users = getVoiceUsers(channelId);
      const me = users.find((u) => u.userId === userId);
      if (me) me.muted = muted;
      io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
    });

    socket.on('voiceToggleDeafen', (deafened: boolean) => {
      const channelId = findUserVoiceChannel(userId);
      if (!channelId) return;
      const users = getVoiceUsers(channelId);
      const me = users.find((u) => u.userId === userId);
      if (me) {
        me.deafened = deafened;
        if (deafened) me.muted = true;
      }
      io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
    });

    // WebRTC signaling - types are browser-only, use unknown for server relay
    socket.on('voiceOffer', (data: { targetSocketId: string; offer: unknown }) => {
      io.to(data.targetSocketId).emit('voiceOffer', {
        fromSocketId: socket.id,
        fromUserId: userId,
        offer: data.offer,
      });
    });

    socket.on('voiceAnswer', (data: { targetSocketId: string; answer: unknown }) => {
      io.to(data.targetSocketId).emit('voiceAnswer', {
        fromSocketId: socket.id,
        answer: data.answer,
      });
    });

    socket.on('voiceIceCandidate', (data: { targetSocketId: string; candidate: unknown }) => {
      io.to(data.targetSocketId).emit('voiceIceCandidate', {
        fromSocketId: socket.id,
        candidate: data.candidate,
      });
    });

    socket.on('getVoiceStates', (serverId: string, callback: (states: Record<string, VoiceUser[]>) => void) => {
      const states: Record<string, VoiceUser[]> = {};
      for (const [channelId, users] of voiceChannels) {
        if (users.length > 0) states[channelId] = users;
      }
      callback(states);
    });

    // === Status ===

    socket.on('updateStatus', async (status: string) => {
      const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
      if (!validStatuses.includes(status)) return;
      const updates: { status: string; invisibleMode?: boolean } = { status };
      if (status === 'invisible') updates.invisibleMode = true;
      else updates.invisibleMode = false;
      await User.findByIdAndUpdate(userId, updates).catch(() => null);
      if (status === 'invisible') {
        socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
        socket.emit('initialStatus', { status: 'invisible' });
      } else {
        io.emit('userStatusChanged', { userId, status });
        socket.emit('initialStatus', { status });
      }
    });

    // === Disconnect ===

    socket.on('disconnect', async () => {
      // Leave voice on disconnect
      const voiceChannelId = findUserVoiceChannel(userId);
      if (voiceChannelId) {
        removeVoiceUser(voiceChannelId, userId);
        const channel = await Channel.findById(voiceChannelId).catch(() => null);
        if (channel) {
          io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
            channelId: voiceChannelId,
            users: getVoiceUsers(voiceChannelId),
          });
        }
      }

      await User.findByIdAndUpdate(userId, { status: 'offline' }).catch(() => null);
      socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
    });
  });
}
