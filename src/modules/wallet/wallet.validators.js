import { z } from 'zod';
import { WALLET_TX_TYPE, values } from '../../config/enums.js';
import { paginationQuerySchema } from '../../validators/common.js';

export const listTransactionsQuery = paginationQuerySchema.extend({
  type: z.enum(values(WALLET_TX_TYPE)).optional(),
});
