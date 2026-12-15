import { sendSuccess } from '../../utils/response.js';
import * as service from './diagnosis.service.js';

export async function diagnose(req, res) {
  const diagnosis = await service.diagnosePhoto(req.user.id, req.file);
  return sendSuccess(res, {
    message: 'Photo analysed. This is a suggestion; please check it before booking.',
    data: { diagnosis },
  });
}
