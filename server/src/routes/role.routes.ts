import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import {
  getRoles,
  createRole,
  updateRole,
  deleteRole,
  assignRole,
  removeRole,
} from '../controllers/role.controller';

const router = Router();

router.use(authenticate);

router.get('/:serverId/roles', getRoles);
router.post('/:serverId/roles', createRole);
router.patch('/roles/:roleId', updateRole);
router.delete('/roles/:roleId', deleteRole);
router.post('/:serverId/members/:memberId/roles/:roleId', assignRole);
router.delete('/:serverId/members/:memberId/roles/:roleId', removeRole);

export default router;
