import 'server-only';

import { createRequire } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';

export { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import { isTemplateStrings, rebuildSqlValue } from '@/lib/db/sqlFragment';

type PrismaGlobal = {
  prismaClientFreshloop?: PrismaClient;
  prismaGenerationKey?: string;
  prismaClientArtifactMtime?: number;
};

const globalForPrisma = globalThis as unknown as PrismaGlobal;

const projectRoot = process.cwd();
const projectRequire = createRequire(join(projectRoot, 'package.json'));
const GENERATED_CLIENT_ENTRY = join(projectRoot, 'node_modules/.prisma/client/index.js');

function clearPrismaModuleCache(): void {
  for (const key of Object.keys(require.cache)) {
    if (
      key.includes(`${join('node_modules', '.prisma', 'client')}`) ||
      key.includes(`${join('node_modules', '@prisma', 'client')}`)
    ) {
      delete require.cache[key];
    }
  }
}

function loadPrismaModule(): typeof import('@prisma/client') {
  if (existsSync(GENERATED_CLIENT_ENTRY)) {
    const mtime = statSync(GENERATED_CLIENT_ENTRY).mtimeMs;
    if (globalForPrisma.prismaClientArtifactMtime !== mtime) {
      clearPrismaModuleCache();
      globalForPrisma.prismaClientArtifactMtime = mtime;
      delete globalForPrisma.prismaClientFreshloop;
      delete globalForPrisma.prismaGenerationKey;
    }
  }
  // Resolve from project root so Next/Turbopack never serves an inlined stale client.
  return projectRequire('@prisma/client') as typeof import('@prisma/client');
}

function prismaGenerationKey(): string {
  const { Prisma } = loadPrismaModule();
  const productFields = Object.keys(Prisma.ProductScalarFieldEnum).sort().join(',');
  const hasSupplier = 'Supplier' in Prisma.ModelName;
  const artifactMtime = existsSync(GENERATED_CLIENT_ENTRY)
    ? String(statSync(GENERATED_CLIENT_ENTRY).mtimeMs)
    : '0';
  return `${artifactMtime}|${productFields}|supplier:${hasSupplier}`;
}

function createPrismaClient(): PrismaClient {
  const { PrismaClient: PrismaClientCtor } = loadPrismaModule();
  return new PrismaClientCtor({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });
}

function assertRequiredDelegates(client: PrismaClient): void {
  const withDelegates = client as unknown as { floorBundlePromo?: { findMany?: unknown } };
  if (typeof withDelegates.floorBundlePromo?.findMany !== 'function') {
    throw new Error(
      'Prisma client is out of date (missing FloorBundlePromo). Run: npm run db:generate — then restart the dev server.'
    );
  }
}

function rebuildLiveSql(value: unknown): unknown {
  const { Prisma } = loadPrismaModule();
  return rebuildSqlValue(value, (strings, values) => {
    const template = Object.assign([...strings], { raw: [...strings] }) as TemplateStringsArray;
    return Prisma.sql(template, ...values);
  });
}

function bindRawQuery(client: PrismaClient, method: '$queryRaw' | '$executeRaw') {
  const run = client[method].bind(client) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => unknown;
  return (query: unknown, ...values: unknown[]) => {
    if (!isTemplateStrings(query)) return run(query as TemplateStringsArray, ...values);
    return run(query, ...values.map((value) => rebuildLiveSql(value)));
  };
}

function getPrismaClient(): PrismaClient {
  const generationKey = prismaGenerationKey();
  if (
    globalForPrisma.prismaClientFreshloop &&
    globalForPrisma.prismaGenerationKey === generationKey
  ) {
    return globalForPrisma.prismaClientFreshloop;
  }

  const client = createPrismaClient();
  assertRequiredDelegates(client);
  globalForPrisma.prismaClientFreshloop = client;
  globalForPrisma.prismaGenerationKey = generationKey;
  return client;
}

/**
 * The running client is loaded with `createRequire`, so a Prisma error it throws
 * is not always `instanceof` the ESM `Prisma` import. This checks the same class.
 */
export function isLivePrismaKnownRequestError(
  error: unknown,
): error is { code: string; meta?: unknown } {
  return prismaErrorCode(error) !== null;
}

/**
 * Lazy proxy so dev HMR cannot keep a stale client missing newly generated models.
 * Raw queries rebuild nested SQL fragments with this client's constructor. The
 * loader drops the module cache when Prisma generates, so a fragment built from
 * the imported `Prisma.sql` is a different class and would be bound as a value.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrismaClient();
    if (prop === '$queryRaw' || prop === '$executeRaw') return bindRawQuery(client, prop);
    const value = Reflect.get(client as object, prop, client);
    return typeof value === 'function'
      ? (value as (...args: unknown[]) => unknown).bind(client)
      : value;
  },
});
