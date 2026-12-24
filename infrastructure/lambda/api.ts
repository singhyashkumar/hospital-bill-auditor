import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  ExecuteStatementCommand,
  RDSDataClient,
  type SqlParameter,
} from '@aws-sdk/client-rds-data';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';

const dataApi = new RDSDataClient({ region: process.env.AWS_REGION });
const cognito = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION });

const reviewSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  rating: z.number().int().min(1).max(5),
  reviewText: z.string().trim().min(15).max(1500),
  website: z.string().max(0).optional(),
}).strict();

const auditSchema = z.object({
  consentToSave: z.literal(true),
  title: z.string().trim().min(2).max(80),
  summary: z.object({
    totalBilled: z.number().finite().min(0).max(1000000000),
    flaggedItemCount: z.number().int().min(0).max(10000),
    matchedItemCount: z.number().int().min(0).max(10000),
    unmatchedItemCount: z.number().int().min(0).max(10000),
  }).strict(),
}).strict();

function response(statusCode: number, payload: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
    body: JSON.stringify(payload),
  };
}

function parseBody(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  if (raw.length > 12_000) throw new Error('REQUEST_TOO_LARGE');
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function getClaims(event: APIGatewayProxyEventV2): Record<string, unknown> {
  // Public routes have no authorizer; private routes receive JWT claims.
  const context = event.requestContext as typeof event.requestContext & {
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
  return context.authorizer?.jwt?.claims ?? {};
}

function getUserSub(event: APIGatewayProxyEventV2): string | null {
  const sub = getClaims(event).sub;
  return typeof sub === 'string' && sub.length <= 128 ? sub : null;
}

function isAdministrator(event: APIGatewayProxyEventV2): boolean {
  const groups = getClaims(event)['cognito:groups'];
  if (Array.isArray(groups)) return groups.includes('admins');
  if (typeof groups === 'string') {
    try {
      const parsed: unknown = JSON.parse(groups);
      return Array.isArray(parsed) && parsed.includes('admins');
    } catch {
      return groups.split(',').map((item) => item.trim()).includes('admins');
    }
  }
  return false;
}

function toSqlParameter(name: string, value: unknown): SqlParameter {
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

async function query(
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number }> {
  const parameters: SqlParameter[] = [];
  let statement = sql;
  values.forEach((value, index) => {
    const number = index + 1;
    statement = statement.replace(new RegExp('\\$' + number + '(?![0-9])', 'g'), ':p' + number);
    parameters.push(toSqlParameter('p' + number, value));
  });

  const resourceArn = process.env.DB_CLUSTER_ARN;
  const secretArn = process.env.DB_SECRET_ARN;
  const databaseName = process.env.DB_NAME;
  if (!resourceArn || !secretArn || !databaseName) {
    throw new Error('DATABASE_CONFIGURATION_MISSING');
  }

  const result = await dataApi.send(new ExecuteStatementCommand({
    resourceArn,
    secretArn,
    database: databaseName,
    sql: statement,
    parameters,
    formatRecordsAs: 'JSON',
  }));

  const rows = result.formattedRecords
    ? JSON.parse(result.formattedRecords) as Array<Record<string, unknown>>
    : [];
  return {
    rows,
    rowCount: typeof result.numberOfRecordsUpdated === 'number'
      ? result.numberOfRecordsUpdated
      : rows.length,
  };
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext.http.method.toUpperCase();
  const path = event.rawPath.replace(/\/+$/, '') || '/';

  try {
    if (method === 'GET' && path === '/health') {
      return response(200, { ok: true, service: 'checkmybill-api' });
    }

    if (method === 'GET' && path === '/v1/me') {
      const userSub = getUserSub(event);
      if (!userSub) return response(401, { error: 'AUTHENTICATION_REQUIRED' });
      const claims = getClaims(event);
      const email = typeof claims.email === 'string' ? claims.email.slice(0, 320) : null;
      const displayName = typeof claims.name === 'string' ? claims.name.slice(0, 80) : null;
      const result = await query(
        `INSERT INTO user_profiles (cognito_sub, email, display_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (cognito_sub)
         DO UPDATE SET email = COALESCE(EXCLUDED.email, user_profiles.email),
                       display_name = COALESCE(EXCLUDED.display_name, user_profiles.display_name),
                       updated_at = NOW()
         RETURNING cognito_sub, email, display_name, created_at, updated_at`,
        [userSub, email, displayName],
      );
      return response(200, { user: result.rows[0] });
    }

    if (method === 'DELETE' && path === '/v1/me') {
      const userSub = getUserSub(event);
      const claims = getClaims(event);
      const username = claims.username ?? claims['cognito:username'];
      if (!userSub || typeof username !== 'string' || username.length > 128) {
        return response(401, { error: 'AUTHENTICATION_REQUIRED' });
      }

      // Delete user-owned database records first. Saved audit summaries cascade
      // from the profile; public community reviews are separate submissions.
      await query('DELETE FROM user_profiles WHERE cognito_sub = $1', [userSub]);

      const userPoolId = process.env.USER_POOL_ID;
      if (!userPoolId) throw new Error('USER_POOL_CONFIGURATION_MISSING');
      await cognito.send(new AdminDeleteUserCommand({
        UserPoolId: userPoolId,
        Username: username,
      }));
      return response(200, { deleted: true });
    }

    if (method === 'GET' && path === '/v1/reviews') {
      const result = await query(
        `SELECT id, display_name AS "displayName", rating, review_text AS "reviewText", submitted_at AS "submittedAt"
         FROM public_reviews WHERE status = 'approved'
         ORDER BY submitted_at DESC LIMIT 20`,
      );
      return response(200, { reviews: result.rows });
    }

    if (method === 'POST' && path === '/v1/reviews') {
      const parsed = reviewSchema.safeParse(parseBody(event));
      if (!parsed.success) return response(400, { error: 'INVALID_REVIEW' });
      const result = await query(
        `INSERT INTO public_reviews (display_name, rating, review_text)
         VALUES ($1, $2, $3)
         RETURNING id, status, submitted_at AS "submittedAt"`,
        [parsed.data.displayName ?? 'CheckMyBill user', parsed.data.rating, parsed.data.reviewText],
      );
      return response(201, { review: result.rows[0], message: 'Your review was submitted for moderation.' });
    }

    if (method === 'GET' && path === '/v1/audits') {
      const userSub = getUserSub(event);
      if (!userSub) return response(401, { error: 'AUTHENTICATION_REQUIRED' });
      const result = await query(
        `SELECT id, title, total_billed AS "totalBilled",
                flagged_item_count AS "flaggedItemCount",
                matched_item_count AS "matchedItemCount",
                unmatched_item_count AS "unmatchedItemCount",
                created_at AS "createdAt"
         FROM saved_audits WHERE cognito_sub = $1
         ORDER BY created_at DESC LIMIT 50`,
        [userSub],
      );
      return response(200, { audits: result.rows });
    }

    if (method === 'POST' && path === '/v1/audits') {
      const userSub = getUserSub(event);
      if (!userSub) return response(401, { error: 'AUTHENTICATION_REQUIRED' });
      const parsed = auditSchema.safeParse(parseBody(event));
      if (!parsed.success) return response(400, { error: 'INVALID_AUDIT_SUMMARY' });
      const { title, summary } = parsed.data;
      const result = await query(
        `INSERT INTO saved_audits
          (cognito_sub, title, total_billed, flagged_item_count, matched_item_count, unmatched_item_count, consented_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         RETURNING id, title, created_at AS "createdAt"`,
        [
          userSub,
          title,
          summary.totalBilled,
          summary.flaggedItemCount,
          summary.matchedItemCount,
          summary.unmatchedItemCount,
        ],
      );
      return response(201, { audit: result.rows[0] });
    }

    if (method === 'DELETE' && path.startsWith('/v1/audits/')) {
      const userSub = getUserSub(event);
      if (!userSub) return response(401, { error: 'AUTHENTICATION_REQUIRED' });
      const auditId = event.pathParameters?.auditId;
      if (!auditId || !/^[0-9a-f-]{36}$/i.test(auditId)) return response(400, { error: 'INVALID_AUDIT_ID' });
      const result = await query(
        'DELETE FROM saved_audits WHERE id = $1 AND cognito_sub = $2 RETURNING id',
        [auditId, userSub],
      );
      return result.rowCount ? response(200, { deleted: true }) : response(404, { error: 'AUDIT_NOT_FOUND' });
    }

    if (method === 'GET' && path === '/v1/admin/reviews') {
      if (!getUserSub(event) || !isAdministrator(event)) {
        return response(403, { error: 'ADMIN_ACCESS_REQUIRED' });
      }
      const result = await query(
        `SELECT id, display_name AS "displayName", rating, review_text AS "reviewText",
                status, submitted_at AS "submittedAt"
         FROM public_reviews WHERE status = 'pending'
         ORDER BY submitted_at ASC LIMIT 100`,
      );
      return response(200, { reviews: result.rows });
    }

    if (method === 'PATCH' && path.startsWith('/v1/admin/reviews/')) {
      const userSub = getUserSub(event);
      if (!userSub || !isAdministrator(event)) return response(403, { error: 'ADMIN_ACCESS_REQUIRED' });
      const reviewId = event.pathParameters?.reviewId;
      if (!reviewId || !/^[0-9a-f-]{36}$/i.test(reviewId)) return response(400, { error: 'INVALID_REVIEW_ID' });
      const body = parseBody(event) as { status?: unknown };
      if (!body || !['approved', 'rejected'].includes(String(body.status))) {
        return response(400, { error: 'INVALID_REVIEW_STATUS' });
      }
      const result = await query(
        `UPDATE public_reviews
         SET status = $1, reviewed_at = NOW(), reviewed_by_sub = $2
         WHERE id = $3 AND status = 'pending'
         RETURNING id, status`,
        [body.status, userSub, reviewId],
      );
      return result.rowCount ? response(200, { review: result.rows[0] }) : response(404, { error: 'PENDING_REVIEW_NOT_FOUND' });
    }

    return response(404, { error: 'NOT_FOUND' });
  } catch (error) {
    const errorCode = error instanceof Error ? error.message : 'UNKNOWN_ERROR';
    if (errorCode === 'REQUEST_TOO_LARGE') return response(413, { error: 'REQUEST_TOO_LARGE' });
    if (errorCode === 'INVALID_JSON') return response(400, { error: 'INVALID_JSON' });
    console.error(JSON.stringify({
      level: 'error',
      message: 'API request failed',
      requestId: event.requestContext.requestId,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    }));
    return response(500, { error: 'INTERNAL_SERVER_ERROR' });
  }
}
