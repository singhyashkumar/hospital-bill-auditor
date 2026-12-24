# CheckMyBill AWS backend

This is a separate TypeScript AWS CDK application. It does not participate in the GitHub Pages build and does not change the live static website.

## Services

- Amazon Cognito user pool for email registration, verification, login and password recovery.
- Amazon API Gateway HTTP API with Cognito JWT authorisation for private routes.
- AWS Lambda (Node.js 24) for API handlers and one-time database bootstrap.
- Amazon RDS for PostgreSQL in isolated private subnets.
- AWS Secrets Manager for generated database credentials.
- CloudWatch log groups with one-month retention.
- GitHub Actions validation; AWS deployment will use short-lived GitHub OIDC credentials, not stored access keys.

The application database role is separate from the RDS administrator role. Only the database bootstrap function can read the administrator secret. The API function can read only the application database secret.

## Data boundaries

The API has no endpoint for uploading bills, PDFs, images or raw OCR text. Bill extraction and analysis remain in the browser. Saved audits require an explicit `consentToSave: true` request and accept only aggregate totals/counts; the schema has no patient name, patient identifier, diagnosis, bill text or line-item columns. Public reviews are stored as pending and are not published until an administrator approves them.

## Cost controls and defaults

- Region defaults to `ap-south-1`.
- RDS starts as a single-AZ `db.t4g.micro`, 20 GiB gp3 storage, no autoscaling and seven-day backups.
- No NAT gateway is created.
- The database is not publicly accessible; its security group accepts PostgreSQL only from the application Lambda security group.
- Secrets Manager is reached through a private VPC interface endpoint.
- Lambda reserved concurrency is limited to five.
- API Gateway default-stage throttling is set to 5 requests/second with a burst of 10.
- RDS, database secrets, Cognito user pool and log groups use retention protection. Stack termination protection is enabled.

The Secrets Manager interface endpoint and RDS instance have ongoing costs. The AWS Free plan currently lists RDS as an available service, but the account's exact credit eligibility and usage must be checked in Billing before creating resources. Do not treat the displayed credits as a guaranteed monthly service allowance.

## Local validation

Use Node.js 24 and npm:

```bash
npm install --no-audit --no-fund
npm run typecheck
npm run synth
```

The synth command downloads the current AWS RDS CA bundle for the selected region from the official AWS trust store and packages it with the database Lambdas. The CA file is generated locally and is intentionally excluded from Git.

## Deployment (after the account-owner setup)

Set the AWS account/region for the CDK environment, then bootstrap the account once:

```bash
npx cdk bootstrap aws://YOUR_ACCOUNT_ID/ap-south-1
```

Deploy the dev stack:

```bash
npx cdk deploy CheckMyBillBackend-dev
```

For GitHub Actions deployment, configure an IAM OIDC provider and a repository-scoped deployment role. The trust policy must restrict `token.actions.githubusercontent.com:sub` to this repository and the intended GitHub environment/branch. Do not create or store IAM user access keys in GitHub.

After a successful deployment, assign the `admins` Cognito group to the owner account through the Cognito console. Group membership must never be self-service. Do not wire the frontend to the API until the account, database schema, login flows and access controls pass integration tests.

## Current status

Infrastructure source is under construction and is not deployed. The live website remains on GitHub Pages and bill processing remains browser-only.
