import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { getRequiredEnv } from '../core/config/app.config.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const rawUrl = getRequiredEnv('DATABASE_URL');
    const sep = rawUrl.includes('?') ? '&' : '?';
    const connectionString = rawUrl.includes('connectTimeout=')
      ? rawUrl
      : `${rawUrl}${sep}connectTimeout=10000&acquireTimeout=20000`;
    const adapter = new PrismaMariaDb(connectionString);
    super({
      adapter,
      transactionOptions: {
        maxWait: 10_000,
        timeout: 20_000,
      },
    });
  }

  async onModuleInit() {
    try {
      await this.$connect();
      this.logger.log('Prisma connected to database successfully.');
    } catch (error) {
      this.logger.warn(
        `Failed to connect to database at startup. Ensure MySQL is running and DATABASE_URL is correct: ${(error as Error).message}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
