import type { CloudFormationCustomResourceEvent } from 'aws-lambda';
import { createDatabasePool } from './database';

const APP_DATABASE_USER = 'checkmybill_app';
const INITIAL_SCHEMA_VERSION = '20261224_001';

const statements = [
  `CREATE TABLE IF NOT EXISTS user_profiles (
    cognito_sub VARCHAR(128) PRIMARY KEY,
    email VARCHAR(320),
    display_name VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS saved_audits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cognito_sub VARCHAR(128) NOT NULL REFERENCES user_profiles(cognito_sub) ON DELETE CASCADE,
    title VARCHAR(80) NOT NULL,
    total_billed NUMERIC(12, 2) NOT NULL CHECK (total_billed >= 0),
    flagged_item_count INTEGER NOT NULL DEFAULT 0 CHECK (flagged_item_count >= 0),
    matched_item_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_item_count >= 0),
    unmatched_item_count INTEGER NOT NULL DEFAULT 0 CHECK (unmatched_item_count >= 0),
    consented_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  'CREATE INDEX IF NOT EXISTS saved_audits_user_created_idx ON saved_audits (cognito_sub, created_at DESC)',
  `CREATE TABLE IF NOT EXISTS public_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name VARCHAR(60) NOT NULL,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    review_text VARCHAR(1500) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ,
    reviewed_by_sub VARCHAR(128)
  )`,
  'CREATE INDEX IF NOT EXISTS public_reviews_status_created_idx ON public_reviews (status, submitted_at DESC)',
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(40) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
];

export async function handler(event: CloudFormationCustomResourceEvent): Promise<{ PhysicalResourceId: string }> {
  const physicalResourceId = 'checkmybill-postgres-schema-v1';
  if (event.RequestType === 'Delete') {
    return { PhysicalResourceId: physicalResourceId };
  }

  const database = createDatabasePool('postgres');

  try {
    const existingRole = await database.query(
      'SELECT 1 FROM pg_roles WHERE rolname = $1',
      [APP_DATABASE_USER],
    );

    if (existingRole.rowCount === 0) {
      await database.query(`CREATE ROLE ${APP_DATABASE_USER} LOGIN`);
    } else {
      await database.query(`ALTER ROLE ${APP_DATABASE_USER} LOGIN`);
    }

    // Aurora Express uses IAM database authentication. No static DB password
    // is created, stored, or sent to Secrets Manager.
    await database.query(`GRANT rds_iam TO ${APP_DATABASE_USER}`);

    for (const statement of statements) {
      await database.query(statement);
    }

    await database.query(
      'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
      [INITIAL_SCHEMA_VERSION],
    );

    await database.query(`GRANT CONNECT ON DATABASE checkmybill TO ${APP_DATABASE_USER}`);
    await database.query(`GRANT USAGE ON SCHEMA public TO ${APP_DATABASE_USER}`);
    await database.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_DATABASE_USER}`,
    );
    await database.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_DATABASE_USER}`,
    );
    await database.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_DATABASE_USER}`,
    );
    await database.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP_DATABASE_USER}`,
    );
  } finally {
    await database.end();
  }

  return { PhysicalResourceId: physicalResourceId };
}
