import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import {
  createServer,
  getServer,
  updateServer,
  deleteServer,
  regenerateInviteCode,
  joinServerByInvite,
  leaveServer,
  getServerMembers,
  getUserServers,
  getTemplates,
  createCategory,
  updateCategory,
  deleteCategory,
  createChannel,
  updateChannel,
  deleteChannel,
  getServerChannels,
} from '../controllers/server.controller';
import { getUnreadCounts } from '../controllers/message.controller';

const router = Router();

router.use(authenticate);

// Server
router.get('/me', getUserServers);
router.get('/templates', getTemplates);
router.post('/', createServer);
router.get('/:serverId/unread-counts', getUnreadCounts);
router.get('/:serverId', getServer);
router.patch('/:serverId', updateServer);
router.post('/:serverId/regenerate-invite', regenerateInviteCode);
router.delete('/:serverId', deleteServer);
router.post('/join/:inviteCode', joinServerByInvite);
router.post('/:serverId/leave', leaveServer);
router.get('/:serverId/members', getServerMembers);

// Category
router.post('/:serverId/categories', createCategory);
router.patch('/categories/:categoryId', updateCategory);
router.delete('/categories/:categoryId', deleteCategory);

// Channel
router.post('/:serverId/channels', createChannel);
router.get('/:serverId/channels', getServerChannels);
router.patch('/channels/:channelId', updateChannel);
router.delete('/channels/:channelId', deleteChannel);

export default router;
