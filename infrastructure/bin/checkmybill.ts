#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { CheckMyBillBackendStack } from '../lib/checkmybill-backend-stack';

const app = new cdk.App();
const stage = String(app.node.tryGetContext('stage') ?? process.env.DEPLOY_ENV ?? 'dev');
const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'ap-south-1';
const account = process.env.CDK_DEFAULT_ACCOUNT;

new CheckMyBillBackendStack(app, `CheckMyBillBackend-${stage}`, {
  env: account ? { account, region } : { region },
  description: 'Private-first CheckMyBill API, Cognito authentication and PostgreSQL backend.',
  stage,
  terminationProtection: true,
});
