import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { scanWithClamd } from './clamav.js';

// Scans an uploaded file BEFORE anything is stored. Fail closed: when scanning is switched on and the scanner
// cannot be reached, the upload is refused (503) instead of letting an unscanned file through.
export async function assertFileIsClean(buffer, { filename } = {}) {
  if (env.VIRUS_SCAN !== 'clamav') return;
  let verdict;
  try {
    verdict = await scanWithClamd(buffer, {
      host: env.CLAMAV_HOST,
      port: env.CLAMAV_PORT,
      timeoutMs: env.CLAMAV_TIMEOUT_MS,
    });
  } catch (err) {
    logger.error({ err }, 'Virus scanner unavailable: upload refused');
    throw AppError.serviceUnavailable(
      'File checking is not available right now. Please try again.',
      {
        code: 'VIRUS_SCAN_UNAVAILABLE',
      },
    );
  }
  if (!verdict.clean) {
    logger.warn(
      { securityEvent: true, signature: verdict.signature, filename },
      'Infected upload blocked',
    );
    throw AppError.unprocessable('Validation failed', [
      { field: 'file', message: 'This file was blocked because it may contain a virus' },
    ]);
  }
}
