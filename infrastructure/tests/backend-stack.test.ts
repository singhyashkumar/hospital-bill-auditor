import test from 'node:test';
import assert from 'node:assert/strict';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CheckMyBillNetworkStack } from '../lib/checkmybill-network-stack';
import { CheckMyBillBackendStack } from '../lib/checkmybill-backend-stack';

function backendTemplates(): { network: Template; backend: Template } {
  const app = new cdk.App();
  const env = {
    account: '123456789012',
    region: 'ap-south-1',
  };
  const networkStack = new CheckMyBillNetworkStack(app, 'CheckMyBillNetworkTest', {
    env,
    stage: 'test',
  });
  const backendStack = new CheckMyBillBackendStack(app, 'CheckMyBillBackendTest', {
    env,
    stage: 'test',
    network: networkStack,
    databaseHost: 'test.cluster-example.ap-south-1.rds.amazonaws.com',
    databaseResourceId: 'cluster-CHECKMYBILLTEST',
  });

  return {
    network: Template.fromStack(networkStack),
    backend: Template.fromStack(backendStack),
  };
}

test('creates three private database subnets and no NAT gateway', () => {
  const { network } = backendTemplates();
  network.resourceCountIs('AWS::EC2::Subnet', 3);
  network.resourceCountIs('AWS::EC2::NatGateway', 0);
  network.resourceCountIs('AWS::EC2::InternetGateway', 0);
  network.resourceCountIs('AWS::RDS::DBSubnetGroup', 1);
});

test('allows PostgreSQL traffic only from the application Lambda security group', () => {
  const { network } = backendTemplates();
  network.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    IpProtocol: 'tcp',
    FromPort: 5432,
    ToPort: 5432,
    SourceSecurityGroupId: Match.anyValue(),
  });
  network.hasResourceProperties('AWS::EC2::SecurityGroupEgress', {
    IpProtocol: 'tcp',
    FromPort: 5432,
    ToPort: 5432,
    DestinationSecurityGroupId: Match.anyValue(),
  });
});

test('uses the current Free Plan-supported Aurora Express database as an external resource', () => {
  const { backend } = backendTemplates();
  backend.resourceCountIs('AWS::RDS::DBCluster', 0);
  backend.resourceCountIs('AWS::RDS::DBInstance', 0);
  backend.resourceCountIs('AWS::SecretsManager::Secret', 0);
  const outputs = backend.toJSON().Outputs as Record<string, { Value?: unknown }>;
  const outputValues = Object.values(outputs).map((output) => JSON.stringify(output.Value));
  assert.ok(outputValues.some((value) => value?.includes('test.cluster-example.ap-south-1.rds.amazonaws.com')));
  assert.ok(outputValues.some((value) => value?.includes('cluster-CHECKMYBILLTEST')));
});

test('attaches backend Lambdas to the private application subnets', () => {
  const { backend } = backendTemplates();
  backend.hasResourceProperties('AWS::Lambda::Function', {
    VpcConfig: Match.objectLike({
      SubnetIds: Match.anyValue(),
      SecurityGroupIds: Match.anyValue(),
    }),
  });
});

test('uses IAM database authentication for the application database user', () => {
  const { backend } = backendTemplates();
  backend.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Effect: 'Allow',
          Action: 'rds-db:connect',
          Resource: Match.anyValue(),
        }),
      ]),
    },
  });
});

test('creates Cognito email authentication and a server-managed admin group', () => {
  const { backend } = backendTemplates();
  backend.resourceCountIs('AWS::Cognito::UserPool', 1);
  backend.hasResourceProperties('AWS::Cognito::UserPool', {
    UsernameAttributes: ['email'],
    AutoVerifiedAttributes: ['email'],
    AdminCreateUserConfig: {
      AllowAdminCreateUserOnly: false,
    },
  });
  backend.hasResourceProperties('AWS::Cognito::UserPoolGroup', {
    GroupName: 'admins',
  });
});

test('protects private account and administrator routes with JWT authorisation', () => {
  const { backend } = backendTemplates();
  backend.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
    AuthorizerType: 'JWT',
    IdentitySource: ['$request.header.Authorization'],
  });
  backend.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'GET /v1/me',
    AuthorizationType: 'JWT',
  });
  backend.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'GET /v1/admin/reviews',
    AuthorizationType: 'JWT',
  });
  backend.hasResourceProperties('AWS::ApiGatewayV2::Route', {
    RouteKey: 'POST /v1/reviews',
    AuthorizationType: 'NONE',
  });
});

test('does not expose a bill-document upload route', () => {
  const { backend } = backendTemplates();
  const resources = backend.toJSON().Resources as Record<string, { Type?: string; Properties?: Record<string, unknown> }>;
  const routes = Object.values(resources)
    .filter((resource) => resource.Type === 'AWS::ApiGatewayV2::Route')
    .map((resource) => resource.Properties?.RouteKey)
    .filter((route): route is string => typeof route === 'string');

  assert.equal(routes.some((route) => route.toLowerCase().includes('bill')), false);
  assert.equal(routes.some((route) => route.toLowerCase().includes('upload')), false);
});
