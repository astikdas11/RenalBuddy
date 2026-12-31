const { PrismaClient } = require('@prisma/client');
const env = require('./env');
const logger = require('./logger');

const prisma = new PrismaClient({
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

async function connectDatabase() {
  await prisma.$connect();
  logger.info({ module: 'db' }, 'PostgreSQL connection established');
}

async function disconnectDatabase() {
  await prisma.$disconnect();
  logger.info({ module: 'db' }, 'PostgreSQL connection closed');
}

module.exports = { prisma, connectDatabase, disconnectDatabase };
