import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import {
  getMessages,
  sendMessage,
  editMessage,
  deleteMessage,
  toggleReaction,
  togglePin,
  getPinnedMessages,
  searchMessages,
  markChannelRead,
} from '../controllers/message.controller';

const router = Router();

router.use(authenticate);

router.post('/:channelId/read', markChannelRead);
router.get('/:channelId/messages', getMessages);
router.post('/:channelId/messages', sendMessage);
router.get('/:channelId/pinned', getPinnedMessages);
router.patch('/messages/:messageId', editMessage);
router.delete('/messages/:messageId', deleteMessage);
router.post('/messages/:messageId/reactions', toggleReaction);
router.patch('/messages/:messageId/pin', togglePin);

export default router;
