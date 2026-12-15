// Every admin endpoint in the API. Add new ones here as phases add them: the protection test below hits
// each one anonymously, as a customer and as a worker, and expects 401 / 403 / 403.
const id = '507f1f77bcf86cd799439011';
export const ADMIN_ENDPOINTS = [
  ['get', '/admin/categories'],
  ['post', '/admin/categories'],
  ['patch', `/admin/categories/${id}`],
  ['get', '/admin/services'],
  ['post', '/admin/services'],
  ['patch', `/admin/services/${id}`],
  ['get', '/admin/bookings'],
  ['get', `/admin/bookings/${id}`],
  ['get', '/admin/worker-documents'],
  ['get', `/admin/worker-documents/${id}`],
  ['post', `/admin/worker-documents/${id}/decision`],
  ['get', '/admin/emergency'],
  ['get', `/admin/emergency/${id}`],
  ['get', '/admin/jobs'],
];
