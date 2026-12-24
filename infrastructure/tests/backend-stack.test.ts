import test from 'node:test';
import assert from 'node:assert/strict';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CheckMyBillBackendStack } from '../lib/checkmybill-backend-stack';

function backendTemplate(): Template {
  const app = new cdk.App();
  const stack = new CheckMyBillBackendStack(app, 'CheckMyBillBackendTest', {
    env: {
      account: '123456789012',
      region: 'ap-south-1',
    },
    stage: 'test',
  });
  return Template.fromStack(stack);
}

test('provisions encrypted Aurora PostgreSQL Serverless with a one-ACU cap', () => {
  const template = backendTemplate();
  template.resourceCountIs('AWS::RDS::DBCluster', 1);
  template.hasResourceProperties('AWS::RDS::DBCluster', {
    Engine: 'aurora-postgresql',
    EngineVersion: '17.4',
    DatabaseName: 'checkmybill',
    StorageEncrypted: true,
    DeletionProtection: true,
    EnableHttpEndpoint: true,
    ServerlessV2ScalingConfiguration: {
      MinCapacity: 0,
      MaxCapacity: 1,
    },
  });
});

test('keeps the database private and creates no NAT gateway', () => {
  const template = backendTemplate();
  template.hasResourceProperties('AWS::RDS::DBInstance', {
    DBInstanceClass: 'db.serverless',
    PubliclyAccessible: false,
  });
  template.resourceCountIs('AWS::EC2::NatGateway', 0);
});

test('creates Cognito email authentication and a server-managed admin group', () => {
  const template = backendTemplate();
  template.resourceCountIs('AWS::Cognito::UserPool', 1);
  template.hasResourceProperties('AWS::Cognito::UserPool', {
    UsernameAttributes: ['email'],
    AutoVerifiedAttributes: ['email'],
    AdminCreateUserConfig: {
      AllowAdminCreateUserOnly: false,
    },
  });
  template.hasResourceProperties('AWS::Cognito::UserPoolGroup', {
    GroupName: 'admins',
  });
});

test('protects private account and administrator routes with JWT authorisation', () => {
  const template = backendTemplate();
  template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
    AuthorizerType: 'JWT',
    IdentitySource: ['$request.header.Authorization'],
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'GET /v1/me',
    AuthorizationType: 'JWT',
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'GET /v1/admin/reviews',
    AuthorizationType: 'JWT',
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'POST /v1/reviews',
    AuthorizationType: 'NONE',
  });
});

test('uses HTTPS Data API without NAT or a direct public PostgreSQL listener', () => {
  const template = backendTemplate();
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Effect: 'Allow',
          Action: 'rds-data:ExecuteStatement',
        }),
      ]),
    },
  });
  template.resourceCountIs('AWS::EC2::NatGateway', 0);
  template.resourceCountIs('AWS::RDS::DBSubnetGroup', 1);
});

test('does not expose a bill-document upload route', () => {
  const template = backendTemplate();
  const resources = template.toJSON().Resources as Record<string, { Type?: string; Properties?: Record<string, unknown> }>;
  const routes = Object.values(resources)
    .filter((resource) => resource.Type === 'AWS::ApiGatewayV2::Route')
    .map((resource) => resource.Properties?.RouteKey)
    .filter((route): route is string => typeof route === 'string');

  assert.equal(routes.some((route) => route.toLowerCase().includes('bill')), false);
  assert.equal(routes.some((route) => route.toLowerCase().includes('upload')), false);
});
