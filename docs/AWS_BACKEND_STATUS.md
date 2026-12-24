# AWS backend implementation status

Last updated: 24 December 2026.

## Current live state

The production website remains a static GitHub Pages deployment. Bill images/PDFs, OCR text and bill line items continue to be processed in the browser. No AWS resources have been created and no backend URL is connected to the live website.

## Backend source prepared

The separate `infrastructure/` project defines Cognito email authentication, an API Gateway HTTP API, Node.js 24 Lambda functions, Aurora PostgreSQL Serverless v2 with the HTTPS Data API, Secrets Manager credentials, database schema bootstrap, moderated public reviews, opt-in aggregate audit storage and an authenticated account-deletion route.

Aurora is private in isolated VPC subnets, encrypted at rest, limited to a 1-ACU maximum, and configured to pause at zero ACUs when idle. Lambda uses the Data API rather than opening a database socket, so the backend does not require a NAT gateway or paid Secrets Manager VPC endpoint.

The API does not accept patient bills, images, PDFs, raw extracted OCR or raw bill line items. Saved audits accept only aggregate totals/counts after explicit consent. Public reviews are pending moderation. Administrative API routes require both a valid Cognito JWT and membership in the server-managed `admins` group.

## Account-owner actions still required before deployment

1. Verify the AWS account plan, credit balance/expiry and current cost estimate in Billing.
2. Enable MFA on the AWS root account and keep root access keys disabled.
3. Create the GitHub Actions OIDC identity provider and a repository/environment-scoped deploy role.
4. Bootstrap CDK in `ap-south-1` before the first deployment.
5. Add the deploy role ARN to the GitHub `aws-dev` environment as `AWS_DEPLOY_ROLE_ARN`.
6. Run the manual development deployment workflow.
7. Assign the intended owner account to the Cognito `admins` group after the user pool has been deployed.

Do not send passwords, root access keys, secret values, database passwords or MFA codes in chat.

## Release gates

- Infrastructure typecheck and synthesis must pass.
- Verify the actual Aurora engine version and Serverless v2 auto-pause feature are available in Mumbai at deploy time.
- Validate RDS Data API permissions and private cluster connectivity.
- Test Cognito registration, email verification, login, token refresh and recovery.
- Test API JWT checks, per-user data ownership, account deletion and admin-group enforcement.
- Test review spam controls, moderation and deletion.
- Complete account data export/deletion and privacy notice review before exposing account features in the frontend.
- Live frontend integration must preserve the existing design, bill-check flow, browser-only OCR and mobile performance.
