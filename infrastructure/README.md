# CheckMyBill AWS backend

This is a separate TypeScript AWS CDK application. It does not participate in the GitHub Pages build and does not change the live static website.

## Services

- Amazon Cognito user pool for email registration, verification, login and password recovery.
- Amazon API Gateway HTTP API with Cognito JWT authorisation for private routes.
- AWS Lambda (Node.js 24) for API handlers and one-time database bootstrap.
- Amazon Aurora PostgreSQL Serverless v2, reached through the authenticated RDS Data API over HTTPS.
- AWS Secrets Manager for generated administrator and least-privilege application database credentials.
- CloudWatch log groups with one-month retention.
- GitHub Actions deployment using short-lived credentials from GitHub OIDC.

## Data boundaries

The API has no endpoint for uploading bills, PDFs, images, OCR text or raw bill line items. Bill extraction and analysis remain in the browser. Saved audits require an explicit `consentToSave: true` request and accept only aggregate totals/counts; the schema has no patient name, patient identifier, diagnosis, bill text or line-item columns. Public reviews are pending moderation by default and can be submitted without an account.

The authenticated account-deletion endpoint removes the user's profile and saved audit summaries, then deletes the Cognito account. Public reviews are community submissions and are not currently associated with a user profile.

## Cost controls and defaults

- Region defaults to `ap-south-1` (Mumbai).
- Aurora PostgreSQL Serverless v2 uses a minimum capacity of 0 ACUs and a maximum of 1 ACU. With a zero minimum, it can automatically pause after the default five-minute idle window.
- Database storage is encrypted. Monitor storage against the AWS Free Plan's published 1 GiB Aurora allowance; storage continues to exist while compute is paused.
- The database sits in isolated private subnets and has no public ingress.
- Lambda functions are not placed in the VPC; they access Aurora only through the authenticated AWS HTTPS Data API.
- No NAT gateway, Secrets Manager interface endpoint, RDS Proxy, or always-running EC2 instance is created.
- API Lambda reserved concurrency is limited to five.
- API Gateway default-stage throttling is set to 5 requests/second with a burst of 10.
- Aurora, Cognito, database secrets and log groups use retention protection.

These settings reduce idle compute and infrastructure costs; they do not guarantee a zero bill. The AWS Billing console remains the source of truth for credit eligibility, credit expiry and actual charges.

## Beginner deployment steps (account-owner actions)

The backend is merged and its source checks pass, but no AWS resources have been created. Keep the live frontend unchanged until the development backend is verified.

### 1. Secure and check the existing AWS account

1. Sign in to the existing AWS account. Do not create another account.
2. Open **IAM → Dashboard** and enable MFA for the root user. Do not create root access keys.
3. Open **Billing and Cost Management → Credits** and confirm the remaining balance and expiry.
4. Open **Billing and Cost Management → Free Tier** and confirm Aurora PostgreSQL Serverless, Cognito, Lambda, API Gateway and other required services are available to this account.
5. Create a small AWS Budget alert (for example, $5) and billing notifications before deploying. Credits reduce eligible charges but are not a hard spending cap.

### 2. Create the GitHub OIDC deployment role

1. In the AWS Console, open **IAM → Identity providers**.
2. Look for a provider whose URL is `https://token.actions.githubusercontent.com`.
3. Open **CloudFormation → Stacks → Create stack → With new resources (standard)**.
4. Choose **Upload a template file** and use `infrastructure/bootstrap/github-actions-oidc.yml` from this repository.
5. If the GitHub provider does not exist, leave `CreateNewOidcProvider=true`.
6. If it already exists, choose `CreateNewOidcProvider=false` and paste its full provider ARN into `ExistingOidcProviderArn`.
7. Name the stack `CheckMyBillGitHubOIDCDev`, continue through the pages, acknowledge that CloudFormation will create IAM resources, and create the stack.
8. When the stack finishes, open its **Outputs** tab and copy `DeploymentRoleArn`. This role trusts only this repository's `aws-dev` GitHub environment and can assume only the standard CDK bootstrap roles in Mumbai.

Do not paste AWS passwords, access keys, secret values or MFA codes into GitHub or chat.

### 3. Bootstrap AWS CDK one time

1. In the AWS Console, choose **CloudShell** from the top navigation bar.
2. Wait for the shell prompt, then run:

```bash
aws sts get-caller-identity --query Account --output text
```

3. Copy the 12-digit account ID returned by that command.
4. Run the following, replacing `YOUR_12_DIGIT_ACCOUNT_ID`:

```bash
npx --yes aws-cdk@2.1151.0 bootstrap aws://YOUR_12_DIGIT_ACCOUNT_ID/ap-south-1
```

5. Wait for the command to finish successfully. This creates the standard CDK deployment roles and asset bucket for the Mumbai Region. The default CDK bootstrap CloudFormation execution role is highly privileged; use this account for the CheckMyBill project and do not give unrelated repositories access to the bootstrap roles.

### 4. Connect GitHub Actions to the deployment role

1. Open the GitHub repository **singhyashkumar/hospital-bill-auditor**.
2. Select **Settings → Environments → New environment**.
3. Name it exactly `aws-dev` and save it.
4. In the environment's deployment branch rules, allow only the `main` branch. Save the rule.
5. Open that environment and choose **Add environment variable**.
6. Set the variable name to `AWS_DEPLOY_ROLE_ARN`.
7. Paste the `DeploymentRoleArn` output from CloudFormation as its value and save.

This is an ARN, not a password or secret key. The workflow uses GitHub OIDC to obtain short-lived AWS credentials; no IAM user access key is stored in the repository.

### 5. Run the development deployment

1. In GitHub, open **Actions**.
2. Select **Deploy CheckMyBill AWS development backend**.
3. Select **Run workflow** on the `main` branch.
4. Open the new run and wait for every job step to finish successfully.
5. Do not connect the live website to the API yet. First complete the authentication, database, privacy and ownership checks.

### 6. Create the owner administrator account

After the development deployment succeeds:

1. In AWS, open **Amazon Cognito → User pools**.
2. Open `checkmybill-dev-users`.
3. Create or invite the owner's user account using the owner email address.
4. Open **Groups → admins → Add users** and add that account.
5. Keep the `admins` group private. Do not expose admin-group membership in public sign-up or frontend controls.

### 7. Verify costs and account lifecycle

Check **Billing → Bills** after the initial deployment and at regular intervals. Aurora compute may pause while idle, but storage, backup storage, Secrets Manager, logging and other resources can still incur charges. The AWS Free Plan ends on the date shown in the account dashboard; upgrade the same account before its end date if you intend to keep AWS resources running. Do not rely on creating another account to reset credits.

## Local validation

Use Node.js 24 and npm:

```bash
npm install --no-audit --no-fund
npm rebuild esbuild
npm test
npm run typecheck
npm run synth
```

## Current status

Infrastructure source and deployment instructions are prepared and merged. No AWS resources have been created and no backend URL is connected to the live website. The live website remains on GitHub Pages and bill processing remains browser-only.