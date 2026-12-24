#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { CheckMyBillNetworkStack } from '../lib/checkmybill-network-stack';
import { CheckMyBillBackendStack } from '../lib/checkmybill-backend-stack';

const app = new cdk.App();
const stage = String(app.node.tryGetContext('stage') ?? process.env.DEPLOY_ENV ?? 'dev');
const phase = String(app.node.tryGetContext('phase') ?? 'network');
const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'ap-south-1';
const account = process.env.CDK_DEFAULT_ACCOUNT;
const env = account ? { account, region } : { region };

const network = new CheckMyBillNetworkStack(app, `CheckMyBillNetwork-${stage}`, {
  env,
  description: 'Private isolated VPC and security groups for CheckMyBill Aurora Express.',
  stage,
  terminationProtection: true,
});

if (phase === 'backend') {
  const databaseHost = String(app.node.tryGetContext('databaseHost') ?? '');
  const databaseResourceId = String(app.node.tryGetContext('databaseResourceId') ?? '');

  if (!databaseHost || !databaseResourceId) {
    throw new Error(
      'Backend deployment requires databaseHost and databaseResourceId context values. ' +
      'Create the Aurora PostgreSQL Express cluster in the network stack first.',
    );
  }

  new CheckMyBillBackendStack(app, `CheckMyBillBackend-${stage}`, {
    env,
    description: 'CheckMyBill Cognito, API Gateway, IAM-authenticated PostgreSQL API and moderation backend.',
    stage,
    network,
    databaseHost,
    databaseResourceId,
    terminationProtection: true,
  });
} else if (phase !== 'network') {
  throw new Error(`Unsupported deployment phase: ${phase}. Use network or backend.`);
}
