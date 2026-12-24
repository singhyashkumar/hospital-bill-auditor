# AWS backend implementation status

Last updated: 24 December 2026.

## Current live state

The production website remains a static GitHub Pages deployment. Bill images/PDFs, OCR text and bill line items continue to be processed in the browser. No AWS resources have been created and no backend URL is connected to the live website.

## Backend source merged

The separate `infrastructure/` project defines Cognito email authentication, an API Gateway HTTP API, Node.js 24 Lambda functions, Aurora PostgreSQL Serverless v2 with the HTTPS Data API, Secrets Manager credentials, database schema bootstrap, moderated public reviews, opt-in aggregate audit storage and an authenticated account-deletion route.

Aurora is private in isolated VPC subnets, encrypted at rest, limited to a 1-ACU maximum, and configured to pause at zero ACUs when idle. Lambda uses the Data API rather than opening a database socket, so the backend does not require a NAT gateway or paid Secrets Manager VPC endpoint.

The API does not accept patient bills, images, PDFs, raw extracted OCR or raw bill line items. Saved audits accept only aggregate totals/counts after explicit consent. Public reviews are pending moderation. Administrative API routes require both a valid Cognito JWT and membership in the server-managed `admins` group.

## Automated checks

- Existing frontend tests, TypeScript checks and static build passed after the backend foundation merge.
- Backend infrastructure TypeScript check and CloudFormation synthesis passed.
- Additional regression tests cover public health response, unknown routes, malformed/oversized requests, strict review validation, honeypot rejection, required authentication and admin-group enforcement.
- CDK assertions check encrypted Aurora Serverless capacity bounds, private database networking, no NAT gateway, Cognito email authentication, JWT-protected account/admin routes, and the absence of a bill-upload route.

## Account-owner actions still required

1. Enable MFA for the existing AWS root account and confirm the credits/Free Plan status.
2. Set a small AWS Budget alert.
3. Create the GitHub OIDC deployment role with `infrastructure/bootstrap/github-actions-oidc.yml` through CloudFormation.
4. Run the one-time CDK bootstrap in CloudShell in `ap-south-1`.
5. Set the GitHub environment variable `AWS_DEPLOY_ROLE_ARN` in the `aws-dev` environment.
6. Run the manual development deployment workflow.
7. Create/invite the owner Cognito user and assign it to the `admins` group after deployment.

Do not send passwords, root access keys, secret values, database passwords or MFA codes in chat.

## Release gates

- Verify the exact Aurora Serverless engine version and Data API availability in Mumbai at deploy time.
- Validate actual AWS charges and service quotas before allowing public use.
- Test Cognito registration, email verification, login, token refresh and recovery.
- Test API JWT checks, per-user data ownership, account deletion and admin-group enforcement.
- Test review spam controls, moderation and deletion.
- Complete account data export/deletion and privacy notice review before exposing account features in the frontend.
- Live frontend integration must preserve the existing design, bill-check flow, browser-only OCR and mobile performance.
