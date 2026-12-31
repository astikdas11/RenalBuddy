const { prisma } = require('../config/database');
const logger = require('../config/logger');

/**
 * Executes a cron handler only if it acquires a PostgreSQL session advisory lock.
 * Prevents duplicate execution across multiple Node.js instances or overlapping ticks.
 * @param {number} lockId
 * @param {string} jobName
 * @param {() => Promise<void>} fn
 */
async function withAdvisoryLock(lockId, jobName, fn) {
  let acquired = false;
  try {
    const rows = await prisma.$queryRaw`SELECT pg_try_advisory_lock(${lockId}) AS acquired`;
    acquired = Boolean(rows?.[0]?.acquired);
    if (!acquired) {
      logger.debug({ module: 'cron', jobName }, 'JOB_SKIPPED_LOCKED');
      return;
    }
    await fn();
  } catch (err) {
    logger.error({ module: 'cron', jobName, errMessage: err.message }, 'Cron job failed');
  } finally {
    if (acquired) {
      await prisma.$queryRaw`SELECT pg_advisory_unlock(${lockId})`.catch(() => {});
    }
  }
}

module.exports = { withAdvisoryLock };
