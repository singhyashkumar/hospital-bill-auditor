# AWS backend implementation status

Last updated: 24 December 2026.

## Current live state

The production website remains a static GitHub Pages deployment. Bill images/PDFs, OCR text and bill line items continue to be processed in the browser. No AWS resources have been created and no backend URL is connected to the live website.

## Foundation being prepared

The separate `infrastructure/` project defines Cognito email authentication, an API Gateway HTTP API, Node.js 24 Lambda functions, private RDS PostgreSQL, Secrets Manager credentials, a limited application database role, a schema bootstrap resource, review moderation, and aggregate-only opt-in audit storage.

The API does not accept patient bills or raw OCR text. The saved-audit schema stores only aggregate totals and counts. Public reviews are pending moderation by default. Administrative API routes require both a valid Cognito JWT and membership in the server-managed `admins` group.

## Account-owner actions still required before deployment

1. Verify the AWS account plan, available credit expiry and current estimated cost in Billing.
2. Enable MFA on the AWS root account and keep root access keys disabled.
3. Run the CDK bootstrap for the selected account/region, or configure the scoped GitHub OIDC role after its trust policy has been reviewed.
4. Upgrade the AWS account to the Paid plan only if AWS blocks a required deployment feature or the account needs to remain available after the Free plan ends.
5. Assign the intended owner account to the Cognito `admins` group after the user pool has been deployed.

Do not send passwords, root access keys, secret values, database passwords or MFA codes in chat.

## Release gates

- Infrastructure typecheck and synthesis must pass.
- Database TLS certificate validation must pass.
- Cognito registration, verification, login, token refresh and recovery must pass.
- API JWT checks, per-user data ownership and admin-group enforcement must pass.
- Review spam controls, moderation and deletion must be tested.
- Account export/deletion and privacy notice updates must be completed before the frontend exposes account features.
- Live frontend integration must preserve the existing design, bill-check flow, browser-only OCR and mobile performance.
