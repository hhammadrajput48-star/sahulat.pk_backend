import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as service from './tasks.service.js';

export async function create(req, res) {
  const task = await service.createTask(req.user, req.valid.body);
  await recordAudit(req, {
    action: 'task.create',
    entity: { kind: 'ProjectTask', id: task._id },
    changes: { project: String(task.project) },
  });
  return sendSuccess(res, { statusCode: 201, message: 'Task created', data: { task } });
}

export async function list(req, res) {
  const { items, meta } = await service.listTasks(req.user, req.valid.query);
  return sendSuccess(res, { data: { tasks: items }, meta });
}

export async function get(req, res) {
  return sendSuccess(res, { data: { task: await service.getTask(req.user, req.valid.params.id) } });
}

export async function update(req, res) {
  const task = await service.updateTask(req.user, req.valid.params.id, req.valid.body);
  await recordAudit(req, {
    action: 'task.update',
    entity: { kind: 'ProjectTask', id: task._id },
    changes: { fields: Object.keys(req.valid.body) },
  });
  return sendSuccess(res, { message: 'Task updated', data: { task } });
}
