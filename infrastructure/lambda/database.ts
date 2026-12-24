import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

/**
 * Builds a PostgreSQL pool authenticated with short-lived IAM tokens.
 * The token is generated for each new connection and is never persisted.
 */
export function createDatabasePool(username: string): Pool {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  const port = Number(process.env.DB_PORT ?? 5432);
  const region = process.env.AWS_REGION;
  const caPath = process.env.RDS_CA_BUNDLE_PATH ?? '/var/task/global-bundle.pem';

  if (!host || !database || !region || !username) {
    throw new Error('DATABASE_CONFIGURATION_MISSING');
  }

  const signer = new Signer({
    hostname: host,
    port,
    username,
    region,
  });

  return new Pool({
    host,
    port,
    database,
    user: username,
    password: async () => signer.getAuthToken(),
    ssl: {
      rejectUnauthorized: true,
      ca: readFileSync(caPath, 'utf8'),
    },
    max: 1,
    idleTimeoutMillis: 3_000,
    connectionTimeoutMillis: 25_000,
    keepAlive: true,
    allowExitOnIdle: true,
  });
}
