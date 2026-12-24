import test from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler } from '../lambda/api';

function event(
  method: string,
  path: string,
  body?: string,
  claims?: Record<string, unknown>,
): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    requestContext: {
      accountId: '123456789012',
      apiId: 'test-api',
      domainName: 'example.execute-api.ap-south-1.amazonaws.com',
      domainPrefix: 'example',
      http: {
        method,
        path,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'CheckMyBill backend tests',
      },
      requestId: 'test-request',
      routeKey: '$default',
      stage: '$default',
      time: '24/Dec/2026:00:00:00 +0000',
      timeEpoch: 1798070400000,
      ...(claims ? {
        authorizer: {
          jwt: {
            claims,
            scopes: [],
          },
        },
      } : {}),
    },
    isBase64Encoded: false,
    ...(body === undefined ? {} : { body }),
  } as unknown as APIGatewayProxyEventV2;
}

test('health endpoint returns a minimal public health response', async () => {
  const result = await handler(event('GET', '/health'));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(String(result.body)), {
    ok: true,
    service: 'checkmybill-api',
  });
});

test('unknown routes are not treated as file or bill upload endpoints', async () => {
  const result = await handler(event('POST', '/v1/bills', JSON.stringify({
    fileName: 'hospital-bill.pdf',
    extractedText: 'patient bill contents',
  })));
  assert.equal(result.statusCode, 404);
});

test('malformed JSON is rejected without contacting the database', async () => {
  const result = await handler(event('POST', '/v1/reviews', '{'));
  assert.equal(result.statusCode, 400);
  assert.equal(JSON.parse(String(result.body)).error, 'INVALID_JSON');
});

test('oversized requests are rejected before database access', async () => {
  const result = await handler(event('POST', '/v1/reviews', ' '.repeat(12_001)));
  assert.equal(result.statusCode, 413);
  assert.equal(JSON.parse(String(result.body)).error, 'REQUEST_TOO_LARGE');
});

test('public reviews reject invalid fields and unexpected payload properties', async () => {
  const tooShort = await handler(event('POST', '/v1/reviews', JSON.stringify({
    rating: 5,
    reviewText: 'Nice',
  })));
  assert.equal(tooShort.statusCode, 400);

  const unexpected = await handler(event('POST', '/v1/reviews', JSON.stringify({
    rating: 5,
    reviewText: 'This is a sufficiently detailed review.',
    patientBill: 'must never be accepted',
  })));
  assert.equal(unexpected.statusCode, 400);
});

test('the review honeypot rejects automated submissions', async () => {
  const result = await handler(event('POST', '/v1/reviews', JSON.stringify({
    rating: 5,
    reviewText: 'This is a sufficiently detailed review.',
    website: 'https://spam.example',
  })));
  assert.equal(result.statusCode, 400);
});

test('private audit routes require a Cognito subject claim', async () => {
  const result = await handler(event('GET', '/v1/audits'));
  assert.equal(result.statusCode, 401);
  assert.equal(JSON.parse(String(result.body)).error, 'AUTHENTICATION_REQUIRED');
});

test('admin routes require a server-supplied administrators group claim', async () => {
  const result = await handler(event('GET', '/v1/admin/reviews', undefined, {
    sub: 'test-user-sub',
    email: 'user@example.com',
    'cognito:groups': '[]',
  }));
  assert.equal(result.statusCode, 403);
  assert.equal(JSON.parse(String(result.body)).error, 'ADMIN_ACCESS_REQUIRED');
});

test('user account deletion requires an authenticated Cognito identity', async () => {
  const result = await handler(event('DELETE', '/v1/me'));
  assert.equal(result.statusCode, 401);
});
