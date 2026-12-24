import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import {
  ExecuteStatementCommand,
  RDSDataClient,
  type SqlParameter,
} from '@aws-sdk/client-rds-data';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';

const region = process.env.AWS_REGION;
const secrets = new SecretsManagerClient({ region });
const dataApi = new RDSDataClient({ region });

interface DatabaseSecret {
  username: string;
  password: string;
}

async function readSecret(secretId: string): Promise<DatabaseSecret> {
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: secretId }));
  if (!result.SecretString) throw new Error('A required database secret is empty.');
  return JSON.parse(result.SecretString) as DatabaseSecret;
}

function parameter(name: string, value: unknown): SqlParameter {
  if (value === null || value === undefined) return { name, value: { isNull: true } };
  if (typeof value === 'string') return { name, value: { stringValue: value } };
  if (typeof value === 'boolean') return { name, value: { booleanValue: value } };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { name, value: { longValue: value } }
      : { name, value: { doubleValue: value } };
  }
  throw new Error('UNSUPPORTED_SQL_PARAMETER');
}

async function execute(
  resourceArn: string,
  secretArn: string,
  database: string,
  sql: string,
  values: unknown[] = [],
): Promise<Array<Record<string, unknown>>> {
  const parameters = values.map((value, index) => parameter('p' + (index + 1), value));
  let statement = sql;
  values.forEach((_value, index) => {
    const number = index + 1;
    statement = statement.replace(new RegExp('\\$' + number + '(?![0-9])', 'g'), ':p' + number);
  });

  const result = await dataApi.send(new ExecuteStatementCommand({
    resourceArn,
    secretArn,
    database,
    sql: statement,
    parameters,
    formatRecordsAs: 'JSON',
  }));
  return result.formattedRecords
    ? JSON.parse(result.formattedRecords) as Array<Record<string, unknown>>
    : [];
}

export async function handler(event: CloudFormationCustomResourceEvent): Promise<{ PhysicalResourceId: string }> {
  const physicalResourceId = 'checkmybill-aurora-schema-v1';
  if (event.RequestType === 'Delete') return { PhysicalResourceId: physicalResourceId };

  const resourceArn = process.env.DB_CLUSTER_ARN;
  const adminSecretArn = process.env.ADMIN_SECRET_ARN;
  const appSecretArn = process.env.APP_SECRET_ARN;
  const databaseName = process.env.DB_NAME;
  if (!resourceArn || !adminSecretArn || !appSecretArn || !databaseName) {
    throw new Error('Database bootstrap configuration is incomplete.');
  }

  const [admin, application] = await Promise.all([
    readSecret(adminSecretArn),
    readSecret(appSecretArn),
  ]);
  if (!admin.username || !admin.password || application.username !== 'checkmybill_app' || !application.password) {
    throw new Error('Database bootstrap credentials are incomplete.');
  }

  const existingRoles = await execute(
    resourceArn,
    adminSecretArn,
    databaseName,
    'SELECT rolname FROM pg_roles WHERE rolname = $1',
    ['checkmybill_app'],
  );
  const escapedPassword = application.password.replaceAll("'", "''");
  if (existingRoles.length) {
    await execute(
      resourceArn,
      adminSecretArn,
      databaseName,
      `ALTER ROLE checkmybill_app WITH LOGIN PASSWORD '${escapedPassword}'`,
    );
  } else {
    await execute(
      resourceArn,
      adminSecretArn,
      databaseName,
      `CREATE ROLE checkmybill_app WITH LOGIN PASSWORD '${escapedPassword}'`,
    );
  }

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
    'GRANT CONNECT ON DATABASE checkmybill TO checkmybill_app',
    'GRANT USAGE ON SCHEMA public TO checkmybill_app',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO checkmybill_app',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO checkmybill_app',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO checkmybill_app',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO checkmybill_app',
  ];

  for (const statement of statements) {
    await execute(resourceArn, adminSecretArn, databaseName, statement);
  }

  return { PhysicalResourceId: physicalResourceId };
}
