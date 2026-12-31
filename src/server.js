const env = require('./config/env');
const logger = require('./config/logger');
const { connectDatabase, disconnectDatabase } = require('./config/database');
const { startCronJobs, stopCronJobs } = require('./jobs');
const app = require('./app');

let server;

async function bootstrap() {
  try {
    await connectDatabase();
    startCronJobs();

    server = app.listen(env.PORT, () => {
      logger.info({ module: 'server', port: env.PORT, env: env.NODE_ENV }, `${env.APP_NAME} listening on port ${env.PORT}`);
    });
  } catch (err) {
    logger.fatal({ module: 'server', errMessage: err.message }, 'Failed to start server');
    process.exit(1);
  }
}

async function shutdown(signal) {
  logger.info({ module: 'server', signal }, 'Graceful shutdown initiated');
  stopCronJobs();

  if (server) {
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  } else {
    await disconnectDatabase();
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

bootstrap();
