import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as cr from 'aws-cdk-lib/custom-resources';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { CheckMyBillNetworkStack } from './checkmybill-network-stack';

export interface CheckMyBillBackendStackProps extends cdk.StackProps {
  stage: string;
  network: CheckMyBillNetworkStack;
  databaseHost: string;
  databaseResourceId: string;
}

export class CheckMyBillBackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CheckMyBillBackendStackProps) {
    super(scope, id, props);

    const appName = 'checkmybill';
    const stage = props.stage;
    const databaseName = 'checkmybill';
    const caBundlePath = path.join(__dirname, '../certs/global-bundle.pem');

    const appDatabaseUserArn = this.formatArn({
      service: 'rds-db',
      resource: 'dbuser',
      resourceName: `${props.databaseResourceId}/checkmybill_app`,
      arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
    });
    const adminDatabaseUserArn = this.formatArn({
      service: 'rds-db',
      resource: 'dbuser',
      resourceName: `${props.databaseResourceId}/postgres`,
      arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
    });

    const commonEnvironment = {
      DB_HOST: props.databaseHost,
      DB_PORT: '5432',
      DB_NAME: databaseName,
      RDS_CA_BUNDLE_PATH: '/var/task/global-bundle.pem',
      NODE_OPTIONS: '--enable-source-maps',
    };

    const bundling: nodejs.BundlingOptions = {
      externalModules: [],
      commandHooks: {
        beforeBundling: () => [],
        beforeInstall: () => [],
        afterBundling: (_inputDir: string, outputDir: string) => [
          `if [ -f "${caBundlePath}" ]; then cp "${caBundlePath}" "${outputDir}/global-bundle.pem"; else echo "RDS CA bundle is fetched by npm run synth"; fi`,
        ],
      },
    };

    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `${appName}-${stage}-users`,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
        fullname: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 12,
        requireDigits: true,
        requireLowercase: true,
        requireUppercase: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(3),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      userVerification: {
        emailSubject: 'Verify your CheckMyBill account',
        emailBody: 'Your CheckMyBill verification code is {####}.',
        emailStyle: cognito.VerificationEmailStyle.CODE,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const userPoolClient = userPool.addClient('WebClient', {
      userPoolClientName: `${appName}-web`,
      generateSecret: false,
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });

    new cognito.CfnUserPoolGroup(this, 'AdministratorsGroup', {
      userPoolId: userPool.userPoolId,
      groupName: 'admins',
      description: 'Privileged CheckMyBill administrators. Membership must be assigned by an account administrator.',
      precedence: 0,
    });

    const apiHandler = new nodejs.NodejsFunction(this, 'ApiHandler', {
      entry: path.join(__dirname, '../lambda/api.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 512,
      timeout: Duration.seconds(28),
      reservedConcurrentExecutions: 5,
      vpc: props.network.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.network.applicationSecurityGroup],
      environment: {
        ...commonEnvironment,
        DB_USER: 'checkmybill_app',
      },
      bundling,
      logRetention: logs.RetentionDays.ONE_MONTH,
      description: 'CheckMyBill authenticated profile, opt-in aggregate audit and public review API.',
    });
    apiHandler.addToRolePolicy(new iam.PolicyStatement({
      actions: ['rds-db:connect'],
      resources: [appDatabaseUserArn],
    }));

    const bootstrapHandler = new nodejs.NodejsFunction(this, 'DatabaseBootstrapHandler', {
      entry: path.join(__dirname, '../lambda/bootstrap-db.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_24_X,
      memorySize: 512,
      timeout: Duration.minutes(5),
      reservedConcurrentExecutions: 1,
      vpc: props.network.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.network.applicationSecurityGroup],
      environment: {
        ...commonEnvironment,
        DB_USER: 'postgres',
      },
      bundling,
      logRetention: logs.RetentionDays.ONE_MONTH,
      description: 'Initialises the CheckMyBill PostgreSQL roles and schema using IAM database authentication.',
    });
    bootstrapHandler.addToRolePolicy(new iam.PolicyStatement({
      actions: ['rds-db:connect'],
      resources: [adminDatabaseUserArn],
    }));

    const databaseBootstrapProvider = new cr.Provider(this, 'DatabaseBootstrapProvider', {
      onEventHandler: bootstrapHandler,
      logRetention: logs.RetentionDays.ONE_MONTH,
    });

    const databaseSchemaBootstrap = new cdk.CustomResource(this, 'DatabaseSchemaBootstrap', {
      serviceToken: databaseBootstrapProvider.serviceToken,
      properties: {
        SchemaVersion: '2026-12-24-003',
        DatabaseName: databaseName,
        DatabaseResourceId: props.databaseResourceId,
      },
    });
    databaseSchemaBootstrap.node.addDependency(props.network);

    const apiAccessLogs = new logs.LogGroup(this, 'ApiAccessLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const api = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `${appName}-${stage}-api`,
      description: 'CheckMyBill API. Bill files and raw OCR content are never accepted by this API.',
      corsPreflight: {
        allowOrigins: ['https://checkmybill.in', 'http://localhost:4173'],
        allowHeaders: ['authorization', 'content-type'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        maxAge: Duration.hours(12),
      },
    });

    const jwtAuthorizer = new authorizers.HttpJwtAuthorizer(
      'CognitoJwtAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
      { jwtAudience: [userPoolClient.userPoolClientId] },
    );
    const integration = new integrations.HttpLambdaIntegration('ApiIntegration', apiHandler);

    api.addRoutes({
      path: '/health',
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });
    api.addRoutes({
      path: '/v1/me',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.DELETE],
      integration,
      authorizer: jwtAuthorizer,
    });
    api.addRoutes({
      path: '/v1/audits',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration,
      authorizer: jwtAuthorizer,
    });
    api.addRoutes({
      path: '/v1/audits/{auditId}',
      methods: [apigwv2.HttpMethod.DELETE],
      integration,
      authorizer: jwtAuthorizer,
    });
    api.addRoutes({
      path: '/v1/reviews',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration,
    });
    api.addRoutes({
      path: '/v1/admin/reviews',
      methods: [apigwv2.HttpMethod.GET],
      integration,
      authorizer: jwtAuthorizer,
    });
    api.addRoutes({
      path: '/v1/admin/reviews/{reviewId}',
      methods: [apigwv2.HttpMethod.PATCH],
      integration,
      authorizer: jwtAuthorizer,
    });

    const stageResource = api.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (stageResource) {
      stageResource.defaultRouteSettings = {
        throttlingBurstLimit: 10,
        throttlingRateLimit: 5,
      };
      stageResource.accessLogSettings = {
        destinationArn: apiAccessLogs.logGroupArn,
        format: JSON.stringify({
          requestId: '$context.requestId',
          routeKey: '$context.routeKey',
          status: '$context.status',
          responseLength: '$context.responseLength',
        }),
      };
      apiAccessLogs.grantWrite(new iam.ServicePrincipal('apigateway.amazonaws.com'));
    }

    new cdk.CfnOutput(this, 'ApiBaseUrl', {
      value: api.apiEndpoint,
      description: 'Backend API base URL. Configure the frontend only after backend verification.',
    });
    new cdk.CfnOutput(this, 'CognitoUserPoolId', {
      value: userPool.userPoolId,
      description: 'Cognito user pool identifier for the CheckMyBill web client.',
    });
    new cdk.CfnOutput(this, 'CognitoWebClientId', {
      value: userPoolClient.userPoolClientId,
      description: 'Public Cognito application client ID. This is not a secret.',
    });
    new cdk.CfnOutput(this, 'DatabaseHost', {
      value: props.databaseHost,
      description: 'Private Aurora PostgreSQL Express endpoint used by the backend.',
    });
    new cdk.CfnOutput(this, 'DatabaseResourceId', {
      value: props.databaseResourceId,
      description: 'Aurora cluster resource identifier used for IAM database authorisation.',
    });
  }
}
