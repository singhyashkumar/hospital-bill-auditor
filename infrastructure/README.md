# CheckMyBill AWS backend

The AWS backend is separate from the current GitHub Pages frontend. It adds account authentication, profile data, optional saved audit summaries and moderated public reviews. The existing bill checker continues to process bill PDFs/images and OCR locally in the browser.

## Services

- Amazon Cognito: email sign-up, verification, password recovery and JWTs.
- Amazon API Gateway HTTP API: public review endpoints and Cognito-authorised private endpoints.
- AWS Lambda (Node.js 24, TypeScript): application and database-schema functions.
- Amazon Aurora PostgreSQL Serverless v2: created separately through AWS **Express configuration** so the database is eligible for the current Free Plan Aurora offer.
- AWS IAM database authentication: short-lived signed PostgreSQL connection tokens; no stored database password.
- Amazon VPC: isolated private subnets, private DB subnet group and security-group-only PostgreSQL access.
- CloudWatch: API access and application logs with one-month retention.
- GitHub Actions OIDC: short-lived deployment credentials; no AWS access keys stored in GitHub.

## Why the database is created separately

AWS currently limits Aurora PostgreSQL's Free Plan offer to clusters created with **Express configuration**. The offer lists up to 4 ACUs and 1 GiB storage per cluster. The CheckMyBill setup uses one cluster, caps it at 1 ACU, and sets its minimum capacity to 0 so it can automatically pause when idle. The database is created in the private VPC created by the first deployment. AWS documents Express configuration as supporting VPC networking and IAM database authentication. See the [Free Plan restrictions](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-free-tier.html) and [Express configuration guide](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/CHAP_GettingStartedAurora.AuroraPostgreSQL.ExpressConfig.html).

The database uses the normal PostgreSQL TLS connection inside the VPC. The API Lambda receives the IAM permission for exactly the `checkmybill_app` database user, and the bootstrap Lambda receives it for the initial `postgres` administrator. PostgreSQL grants the `rds_iam` role to the application database user. IAM tokens are generated when new database connections are opened; no permanent database password is generated or stored.

## Data boundaries

The API has no endpoint for uploading bills, PDFs, images, OCR text or raw bill line items. Bill extraction and analysis remain in the browser.

Saved audits require explicit `consentToSave: true` and store only an audit title, total billed amount and counts of matched/flagged/unmatched entries. No patient name, patient identifier, diagnosis, bill text or line-item details are stored. Public reviews are accepted without login, stored as pending, and are not displayed publicly until approved by an administrator.

The authenticated `DELETE /v1/me` endpoint deletes the user's profile and saved audit summaries. When the frontend account settings are connected, the signed-in client must also call Cognito's authenticated `DeleteUser` operation to delete the Cognito identity.

## Cost and security controls

- Mumbai Region: `ap-south-1`.
- One Aurora PostgreSQL Express cluster; maximum 1 ACU, minimum 0 ACUs, default five-minute idle pause.
- Aurora storage is encrypted with the AWS/RDS service-owned key. Monitor its usage against the Free Plan's 1 GiB offer.
- Aurora is associated with private isolated subnets; the internet access gateway is disabled once VPC networking is complete.
- The DB security group allows TCP 5432 only from the backend Lambda security group.
- Lambda functions run in the same private VPC; there is no NAT gateway, public database access, RDS Proxy or Secrets Manager database credential.
- PostgreSQL IAM access is restricted to two named users: the bootstrap `postgres` user and application `checkmybill_app` user.
- API Lambda reserved concurrency is limited to five. API Gateway throttling is set to 5 requests/second with a burst of 10.
- Database resources use deletion protection/retention where available. Log retention is one month.

These controls reduce exposure and idle compute, but do not guarantee a zero AWS bill. Aurora storage, database I/O, Lambda, API Gateway, Cognito and log usage still need to be monitored in Billing. The AWS Free Plan's exact remaining credits, limits and expiry are shown in the account's Billing console.

## Beginner AWS setup

The source code is merged and the CI checks pass. **No AWS resources have been deployed yet.** Follow the steps in order. Use the existing AWS account; do not create another account.

### 1. Secure and check the AWS account

1. Sign in to the existing AWS account.
2. Open **IAM → Dashboard** and enable MFA for the root user. Do not create root access keys.
3. Open **Billing and Cost Management → Credits** and confirm the credit balance and expiry.
4. Open **Billing and Cost Management → Free Tier** and confirm the account still has Free Plan access.
5. Create an AWS Budget alert with a low threshold (for example, $5) and billing notifications. Credits are not a hard spending cap.

### 2. Create the GitHub OIDC deployment role

1. In the AWS Console, open **IAM → Identity providers**.
2. Check whether a provider with URL `https://token.actions.githubusercontent.com` already exists.
3. Open **CloudFormation → Stacks → Create stack → With new resources (standard)**.
4. Download the [GitHub OIDC CloudFormation template](https://raw.githubusercontent.com/singhyashkumar/hospital-bill-auditor/main/infrastructure/bootstrap/github-actions-oidc.yml).
5. Choose **Upload a template file** and upload that YAML file.
6. Name the stack `CheckMyBillGitHubOIDCDev`.
7. If the GitHub OIDC provider does not exist, keep `CreateNewOidcProvider=true`.
8. If it already exists, set `CreateNewOidcProvider=false` and paste the existing provider's full ARN into `ExistingOidcProviderArn`.
9. Continue, acknowledge the IAM resources, and create the stack.
10. When it finishes, open the **Outputs** tab and copy `DeploymentRoleArn`.

The role trusts only this repository's `aws-dev` GitHub environment and can assume only the standard CDK bootstrap roles in Mumbai. Never paste AWS passwords, access keys, secret values or MFA codes into GitHub or chat.

### 3. Bootstrap AWS CDK once

1. In the AWS Console, select **CloudShell** from the top navigation bar.
2. Wait for the terminal prompt and run:

```bash
aws sts get-caller-identity --query Account --output text
```

3. Copy the 12-digit account ID returned by the command.
4. Run the following command, replacing `YOUR_12_DIGIT_ACCOUNT_ID`:

```bash
npx --yes aws-cdk@2.1151.0 bootstrap aws://YOUR_12_DIGIT_ACCOUNT_ID/ap-south-1
```

5. Wait until the bootstrap command completes successfully.

The standard CDK bootstrap creates a CloudFormation execution role with broad permissions. Keep the AWS deployment role restricted to this repository/environment, do not share the bootstrap roles with other repositories, and do not use this AWS account for unrelated experiments.

### 4. Create the GitHub deployment environment

1. Open the GitHub repository **singhyashkumar/hospital-bill-auditor**.
2. Choose **Settings → Environments → New environment**.
3. Name the environment exactly `aws-dev`.
4. Set its deployment branch rule to allow only `main`.
5. Add an environment variable:
   - Name: `AWS_DEPLOY_ROLE_ARN`
   - Value: the `DeploymentRoleArn` copied from CloudFormation.
6. Save the environment.

This is a role ARN, not a password or secret key. GitHub Actions uses OIDC for short-lived credentials.

### 5. Deploy the private network

1. Open **Actions** in the GitHub repository.
2. Select **Deploy CheckMyBill AWS development backend**.
3. Choose **Run workflow** on branch `main`.
4. Select phase `network` and run the workflow.
5. Wait for the workflow to finish successfully.
6. Open the workflow run, expand the **Deploy private network foundation** step and copy the outputs:
   - `VpcId`
   - `DatabaseSubnetGroupName`
   - `DatabaseSecurityGroupId`

This creates the isolated VPC, subnet group and database firewall. It does not create the database yet.

### 6. Create Aurora PostgreSQL using Express configuration

1. In AWS, open **RDS → Databases** and confirm the Region is **Asia Pacific (Mumbai) — ap-south-1**.
2. Find **Create with express configuration** and choose **Create**. Do not choose **Create with full configuration**.
3. Set the cluster identifier to `checkmybill-dev-postgres`.
4. Set the initial database name to `checkmybill`.
5. Keep the master database username as `postgres`.
6. Set the capacity range to minimum `0 ACUs` and maximum `1 ACU`.
7. Under network access, choose **VPC** (not the internet access gateway).
8. Select the `VpcId` output from the network deployment.
9. Select the `DatabaseSubnetGroupName` output.
10. Select the `DatabaseSecurityGroupId` output.
11. Create the database and wait until its status is **Available**.

Express configuration enables IAM database authentication automatically. Do not create or share a database password. The database should be in the VPC with the internet access gateway disabled. Before continuing, verify in the cluster details that VPC networking is enabled and the internet access gateway is disabled. AWS explains how to verify these settings in its [Express configuration guide](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/CHAP_GettingStartedAurora.AuroraPostgreSQL.ExpressConfig.html).

### 7. Add the database's non-secret connection details to GitHub

In the RDS database details, copy:

- The **Writer endpoint** hostname (not a URL and not a port).
- The **Cluster resource ID** (starts with `cluster-`; it is not the cluster name or ARN).

In GitHub, open **Settings → Environments → aws-dev** and add these two environment variables:

- `AURORA_DB_HOST` = the writer endpoint hostname.
- `AURORA_CLUSTER_RESOURCE_ID` = the cluster resource ID.

These values are identifiers, not database passwords.

### 8. Deploy the login and API backend

1. Return to GitHub **Actions → Deploy CheckMyBill AWS development backend**.
2. Choose **Run workflow** on `main`.
3. Select phase `backend`.
4. Run it and wait for the database bootstrap, Cognito, API Gateway and Lambda deployment to finish.
5. Open the successful run and copy the outputs `ApiBaseUrl`, `CognitoUserPoolId` and `CognitoWebClientId`. These are identifiers, not credentials.

Do not add these values to the live frontend until backend checks and the user-account flow have been verified.

### 9. Check billing and the Free Plan end date

Check **Billing → Bills** after deployment and periodically. Aurora can pause while idle, but storage and other active resources can still cost money. AWS says the Free Plan closes automatically when it expires; upgrade the same account before its end date if you want to keep AWS resources and data available. Any eligible remaining credits carry over to the Paid Plan until their own expiry.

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

The code and setup instructions are merged. CI tests validate route access, input constraints, private networking, IAM database authentication and the absence of bill-upload routes. No AWS resources are created and no backend URL is connected to the live website. The current site remains on GitHub Pages, and bill processing remains browser-only.
