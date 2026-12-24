import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

const secrets = new SecretsManagerClient({ region: process.env.AWS_REGION });

interface DatabaseSecret {
  username: string;
  password: string;
  host?: string;
  port?: number;
  dbname?: string;
}

async function readSecret(secretId: string): Promise<DatabaseSecret> {
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: secretId }));
  if (!result.SecretString) throw new Error('A required database secret is empty.');
  return JSON.parse(result.SecretString) as DatabaseSecret;
}

export async function handler(event: CloudFormationCustomResourceEvent): Promise<{ PhysicalResourceId: string }> {
  const physicalResourceId = 'checkmybill-postgres-schema-v1';
  if (event.RequestType === 'Delete') return { PhysicalResourceId: physicalResourceId };

  const adminSecretArn = process.env.ADMIN_SECRET_ARN;
  const appSecretArn = process.env.APP_SECRET_ARN;
  const host = process.env.DB_HOST;
  const databaseName = process.env.DB_NAME;
  if (!adminSecretArn || !appSecretArn || !host || !databaseName) {
    throw new Error('Database bootstrap configuration is incomplete.');
  }

  const [admin, application] = await Promise.all([
    readSecret(adminSecretArn),
    readSecret(appSecretArn),
  ]);
  if (!admin.username || !admin.password || !application.username || !application.password) {
    throw new Error('Database bootstrap credentials are incomplete.');
  }

  const pool = new Pool({
    host,
    port: Number(process.env.DB_PORT ?? 5432),
    database: databaseName,
    user: admin.username,
    password: admin.password,
    ssl: {
      rejectUnauthorized: true,
      ca: readFileSync(process.env.RDS_CA_BUNDLE_PATH ?? '/var/task/ap-south-1-bundle.pem', 'utf8'),
    },
    max: 1,
    connectionTimeoutMillis: 10_000,
  });

  try {
    const appPassword = application.password.replaceAll("'", "''");
    const roleResult = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [application.username]);
    if (roleResult.rowCount) {
      await pool.query(`ALTER ROLE checkmybill_app WITH LOGIN PASSWORD '${appPassword}'`);
    } else {
      await pool.query(`CREATE ROLE checkmybill_app WITH LOGIN PASSWORD '${appPassword}'`);
    }

    const schemaSql = `
      CREATE TABLE IF NOT EXISTS user_profiles (
        cognito_sub VARCHAR(128) PRIMARY KEY,
        email VARCHAR(320),
        display_name VARCHAR(80),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS saved_audits (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        cognito_sub VARCHAR(128) NOT NULL REFERENCES user_profiles(cognito_sub) ON DELETE CASCADE,
        title VARCHAR(80) NOT NULL,
        total_billed NUMERIC(12, 2) NOT NULL CHECK (total_billed >= 0),
        flagged_item_count INTEGER NOT NULL DEFAULT 0 CHECK (flagged_item_count >= 0),
        matched_item_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_item_count >= 0),
        unmatched_item_count INTEGER NOT NULL DEFAULT 0 CHECK (unmatched_item_count >= 0),
        consented_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS saved_audits_user_created_idx
        ON saved_audits (cognito_sub, created_at DESC);

      CREATE TABLE IF NOT EXISTS public_reviews (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        display_name VARCHAR(60) NOT NULL,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        review_text VARCHAR(1500) NOT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'approved', 'rejected')),
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        reviewed_at TIMESTAMPTZ,
        reviewed_by_sub VARCHAR(128)
      );

      CREATE INDEX IF NOT EXISTS public_reviews_status_created_idx
        ON public_reviews (status, submitted_at DESC);
    `;
    await pool.query(schemaSql);
    await pool.query('GRANT CONNECT ON DATABASE checkmybill TO checkmybill_app');
    await pool.query('GRANT USAGE ON SCHEMA public TO checkmybill_app');
    await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO checkmybill_app');
    await pool.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO checkmybill_app');
    await pool.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO checkmybill_app',
    );
    await pool.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO checkmybill_app',
    );
  } finally {
    await pool.end();
  }

  return { PhysicalResourceId: physicalResourceId };
}
