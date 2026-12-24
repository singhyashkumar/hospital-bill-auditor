# AWS backend implementation status

Last updated: 24 December 2026.

## Current live state

The production website remains a static GitHub Pages deployment. Bill images/PDFs, OCR text and bill line items continue to be processed in the browser. No AWS resources have been created and no backend URL is connected to the live website.

## Backend source prepared

The separate `infrastructure/` project defines:
- Cognito email sign-up, email verification, password recovery and a server-managed `admins` group.
- API Gateway HTTP API with JWT authorization for private routes.
- Node.js 24 Lambda API and schema-bootstrap functions.
- Aurora PostgreSQL Serverless v2 created by the account owner through AWS Express configuration, inside the private VPC.
- IAM database authentication with short-lived tokens for PostgreSQL users `postgres` (bootstrap) and `checkmybill_app` (application).
- Private isolated subnets, a DB subnet group, and a security group that permits PostgreSQL only from the backend Lambda security group.
- Public moderated reviews and optional saved aggregate audit summaries.
- No bill/document upload endpoint; all bill files, OCR and line items remain local to the browser.

The Free Plan restriction is important: AWS states that its Aurora PostgreSQL Free Plan offer supports only clusters created with Express configuration. The CDK code therefore creates the private network first; the account owner creates the Express database within it; the second deployment connects the backend to that database. The cluster is capped at 1 ACU and can auto-pause at 0 ACUs.

## Automated checks

- Existing frontend tests, TypeScript checks and static build are separate from the backend.
- Backend tests cover public health, unknown routes, malformed and oversized requests, strict review validation, honeypot rejection, private route authentication and admin-group enforcement.
- CDK tests check private isolated networking, zero NAT gateways, the PostgreSQL security-group rule, Aurora as a separately created Express resource, IAM DB connection policy, Cognito and JWT routes, and the absence of bill-upload routes.
- Backend CI runs tests, TypeScript validation and CloudFormation synthesis.

## Account-owner actions still required

1. Enable MFA on the existing AWS root account, check credits/Free Plan availability and create a small budget alert.
2. Create the GitHub OIDC role using `infrastructure/bootstrap/github-actions-oidc.yml`.
3. Bootstrap CDK in `ap-south-1` once using AWS CloudShell.
4. Create the GitHub `aws-dev` environment and add `AWS_DEPLOY_ROLE_ARN`.
5. Run the `network` deployment phase.
6. Create the Aurora PostgreSQL database using **Express configuration**, placing it in the private VPC/subnet group/security group from the network outputs. Set capacity 0–1 ACUs and initial database `checkmybill`.
7. Add `AURORA_DB_HOST` and `AURORA_CLUSTER_RESOURCE_ID` to the GitHub `aws-dev` environment.
8. Run the `backend` deployment phase.
9. Share the non-secret outputs `ApiBaseUrl`, `CognitoUserPoolId` and `CognitoWebClientId) so the frontend can be connected after verification.

Do not send passwords, root access keys, database passwords, secret values or MFA codes in chat.

## Release gates

- Verify Aurora Express is in the VPC, with the internet access gateway disabled.
- Confirm IAM PostgreSQL authentication and the `rds_iam` application-user grant.
- Test Cognito registration, email verification, login, token refresh and recovery.
- Test API JWT checks, per-user data ownership, saved-audit consent, review moderation and account/data deletion.
- Complete privacy notice changes before exposing account features in the frontend.
- Live frontend integration must preserve the existing design, browser-only bill processing and mobile performance.
