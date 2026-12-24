# CheckMyBill AWS backend

This is a separate TypeScript AWS CDK application. It does not participate in the GitHub Pages build and does not change the live static website.

## Services

- Amazon Cognito user pool for email registration, verification, login and password recovery.
- Amazon API Gateway HTTP API with Cognito JWT authorisation for private routes.
- AWS Lambda (Node.js 24) for API handlers and the one-time database bootstrap.
- Amazon Aurora PostgreSQL Serverless v2, reached through the authenticated RDS Data API over HTTPS.
- AWS Secrets Manager for generated administrator and least-privilege application database credentials.
- CloudWatch log groups with one-month retention.
- A separate GitHub Actions deployment workflow using short-lived AWS credentials through GitHub OIDC.

## Data boundaries

The API has no endpoint for uploading bills, PDFs, images, OCR text or raw bill line items. Bill extraction and analysis remain in the browser. Saved audits require an explicit `consentToSave: true` request and accept only aggregate totals/counts; the schema has no patient name, patient identifier, diagnosis, bill text or line-item columns. Public reviews are pending moderation by default and can be submitted without an account.

The authenticated account-deletion endpoint removes the user's profile and saved audit summaries, then deletes the Cognito account. Public reviews are community submissions and are not currently associated with a user profile.

## Cost controls and defaults

- Region defaults to `ap-south-1` (Mumbai).
- Aurora PostgreSQL Serverless v2 uses a minimum capacity of 0 ACUs and a maximum of 1 ACU. It can pause after the default five-minute idle window.
- Database storage is encrypted and limited to the small initial workload; monitor the Free Plan's 1 GiB cluster-storage allowance.
- The database sits in isolated private subnets and has no public ingress.
- Lambda functions are not placed in the VPC; they access Aurora only through the authenticated AWS HTTPS Data API.
- No NAT gateway, Secrets Manager interface endpoint, RDS Proxy, or always-running EC2 instance is created.
- API Lambda reserved concurrency is limited to five.
- API Gateway default-stage throttling is set to 5 requests/second with a burst of 10.
- Aurora, Cognito, database secrets and log groups use retention protection.

AWS's current database Free Plan page lists Aurora PostgreSQL Serverless with up to 4 ACUs and 1 GiB of storage per cluster. This stack caps capacity at 1 ACU, but database storage and other non-compute resources still have costs/limits. The database's compute may pause while idle; storage does not. The AWS Billing console is the source of truth for the account's credits and actual charges.

## Local validation

Use Node.js 24 and npm:

```bash
npm install --no-audit --no-fund
npm rebuild esbuild
npm run typecheck
npm run synth
```

## Deployment

The manual workflow is `.github/workflows/backend-deploy.yml`. It runs in the GitHub environment `aws-dev` and expects the non-secret GitHub environment variable `AWS_DEPLOY_ROLE_ARN`. The IAM role trust policy must restrict GitHub OIDC to:

```
repo:singhyashkumar/hospital-bill-auditor:environment:aws-dev
```

The AWS account needs the GitHub OIDC identity provider and CDK bootstrap roles in `ap-south-1`. Do not create or store long-lived IAM user access keys in GitHub. The deploy workflow is manual only and does not run on pushes.

After a successful deployment, assign the owner account to the Cognito `admins` group through the Cognito console. Group membership must never be self-service. Do not wire the frontend to the API until registration, authorisation, ownership, review moderation and account deletion pass integration tests.

## Current status

Infrastructure source is prepared but not deployed. No AWS resources have been created and no backend URL is connected to the live website. The live website remains on GitHub Pages and bill processing remains browser-only.
