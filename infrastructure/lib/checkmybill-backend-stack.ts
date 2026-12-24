import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as cr from 'aws-cdk-lib/custom-resources';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export interface CheckMyBillBackendStackProps extends cdk.StackProps {
  stage: string;
}

export class CheckMyBillBackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CheckMyBillBackendStackProps) {
    super(scope, id, props);

    const appName = 'checkmybill';
    const stage = props.stage;
    const lambdaRuntime = lambda.Runtime.NODEJS_24_X;
    const caBundleFileName = `${this.region}-bundle.pem`;
    const caBundlePath = path.join(__dirname, '../certs', caBundleFileName);

    // Isolated subnets and no NAT gateways keep the database private and avoid
    // the recurring cost of NAT gateways. Only the Secrets Manager interface
    // endpoint is opened to the application security group.
    const vpc = new ec2.Vpc(this, 'BackendVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
      enableDnsSupport: true,
      enableDnsHostnames: true,
    });

    const applicationSecurityGroup = new ec2.SecurityGroup(this, 'ApplicationSecurityGroup', {
      vpc,
      description: 'Outbound access for CheckMyBill API and database bootstrap Lambdas.',
      allowAllOutbound: true,
    });

    const databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'PostgreSQL accepts connections only from CheckMyBill Lambda functions.',
      allowAllOutbound: false,
    });

    const secretsEndpointSecurityGroup = new ec2.SecurityGroup(this, 'SecretsEndpointSecurityGroup', {
      vpc,
      description: 'HTTPS access to Secrets Manager from CheckMyBill Lambda functions.',
      allowAllOutbound: false,
    });
    secretsEndpointSecurityGroup.addIngressRule(
      applicationSecurityGroup,
      ec2.Port.tcp(443),
      'Allow application Lambdas to retrieve database credentials.',
    );
    applicationSecurityGroup.addEgressRule(
      secretsEndpointSecurityGroup,
      ec2.Port.tcp(443),
      'Allow TLS connections to the Secrets Manager VPC endpoint.',
    );
    applicationSecurityGroup.addEgressRule(
      databaseSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow connections to the private PostgreSQL database.',
    );
    databaseSecurityGroup.addIngressRule(
      applicationSecurityGroup,
      ec2.Port.tcp(5432),
      'Only the application security group can connect to PostgreSQL.',
    );

    vpc.addInterfaceEndpoint('SecretsManagerEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
      privateDnsEnabled: true,
      securityGroups: [secretsEndpointSecurityGroup],
      subnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
    });

    const databaseEngine = rds.DatabaseInstanceEngine.postgres({
      version: rds.PostgresEngineVersion.of('17.4', '17'),
    });
    const databaseParameters = new rds.ParameterGroup(this, 'PostgresParameterGroup', {
      engine: databaseEngine,
      description: 'Require encrypted TLS connections to CheckMyBill PostgreSQL.',
      parameters: { 'rds.force_ssl': '1' },
    });

    const database = new rds.DatabaseInstance(this, 'PostgresDatabase', {
      databaseName: 'checkmybill',
      engine: databaseEngine,
      instanceIdentifier: `${appName}-${stage}-postgres`,
      credentials: rds.Credentials.fromGeneratedSecret('checkmybill_admin', {
        secretName: `/${appName}/${stage}/database/admin`,
      }),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [databaseSecurityGroup],
      parameterGroup: databaseParameters,
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.BURSTABLE4_GRAVITON,
        ec2.InstanceSize.MICRO,
      ),
      allocatedStorage: 20,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: false,
      publiclyAccessible: false,
      backupRetention: Duration.days(7),
      autoMinorVersionUpgrade: true,
      enablePerformanceInsights: false,
      deletionProtection: true,
      deleteAutomatedBackups: false,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    if (!database.secret) {
      throw new Error('RDS did not create its expected administrator secret.');
    }

    const applicationDatabaseSecret = new secretsmanager.Secret(this, 'ApplicationDatabaseSecret', {
      secretName: `/${appName}/${stage}/database/application`,
      description: 'Least-privilege PostgreSQL login for CheckMyBill application Lambdas.',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'checkmybill_app' }),
        generateStringKey: 'password',
        passwordLength: 48,
        excludePunctuation: true,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const secretReaderEnvironment = {
      DB_HOST: database.dbInstanceEndpointAddress,
      DB_PORT: database.dbInstanceEndpointPort,
      DB_NAME: 'checkmybill',
      DB_SECRET_ARN: applicationDatabaseSecret.secretArn,
      RDS_CA_BUNDLE_PATH: `/var/task/${caBundleFileName}`,
      NODE_OPTIONS: '--enable-source-maps',
    };

    const commonBundling: nodejs.BundlingOptions = {
      externalModules: [],
      commandHooks: {
        beforeBundling: () => [],
        beforeInstall: () => [],
        afterBundling: (_inputDir: string, outputDir: string) => [
          `cp "${caBundlePath}" "${outputDir}/ap-south-1-bundle.pem"`,
        ],
      },
    };

    const apiHandler = new nodejs.NodejsFunction(this, 'ApiHandler', {
      entry: path.join(__dirname, '../lambda/api.ts'),
      handler: 'handler',
      runtime: lambdaRuntime,
      memorySize: 512,
      timeout: Duration.seconds(15),
      reservedConcurrentExecutions: 5,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [applicationSecurityGroup],
      environment: secretReaderEnvironment,
      bundling: commonBundling,
      logRetention: logs.RetentionDays.ONE_MONTH,
      description: 'CheckMyBill authenticated profile, opt-in audit and public review API.',
    });
    applicationDatabaseSecret.grantRead(apiHandler);

    const bootstrapHandler = new nodejs.NodejsFunction(this, 'DatabaseBootstrapHandler', {
      entry: path.join(__dirname, '../lambda/bootstrap-db.ts'),
      handler: 'handler',
      runtime: lambdaRuntime,
      memorySize: 512,
      timeout: Duration.minutes(5),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [applicationSecurityGroup],
      environment: {
        DB_HOST: database.dbInstanceEndpointAddress,
        DB_PORT: database.dbInstanceEndpointPort,
        DB_NAME: 'checkmybill',
        ADMIN_SECRET_ARN: database.secret.secretArn,
        APP_SECRET_ARN: applicationDatabaseSecret.secretArn,
        RDS_CA_BUNDLE_PATH: `/var/task/${caBundleFileName}`,
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: {
        ...commonBundling,
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (_inputDir: string, outputDir: string) => [
            `cp "${caBundlePath}" "${outputDir}/ap-south-1-bundle.pem"`,
          ],
        },
      },
      logRetention: logs.RetentionDays.ONE_MONTH,
      description: 'One-time database role and schema bootstrap, invoked by CloudFormation only.',
    });
    database.secret.grantRead(bootstrapHandler);
    applicationDatabaseSecret.grantRead(bootstrapHandler);

    const databaseBootstrapProvider = new cr.Provider(this, 'DatabaseBootstrapProvider', {
      onEventHandler: bootstrapHandler,
      logRetention: logs.RetentionDays.ONE_MONTH,
    });

    const databaseSchemaBootstrap = new cdk.CustomResource(this, 'DatabaseSchemaBootstrap', {
      serviceToken: databaseBootstrapProvider.serviceToken,
      properties: {
        SchemaVersion: '2026-12-24-001',
        DatabaseName: 'checkmybill',
      },
    });
    databaseSchemaBootstrap.node.addDependency(database);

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

    const apiAccessLogs = new logs.LogGroup(this, 'ApiAccessLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const api = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `${appName}-${stage}-api`,
      description: 'CheckMyBill API. Bill files and raw bill line items are not accepted by this API.',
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
      methods: [apigwv2.HttpMethod.GET],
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
    new cdk.CfnOutput(this, 'DatabaseEndpoint', {
      value: database.dbInstanceEndpointAddress,
      description: 'Private RDS endpoint; it is not reachable from the public internet.',
    });
    new cdk.CfnOutput(this, 'DatabaseApplicationSecretArn', {
      value: applicationDatabaseSecret.secretArn,
      description: 'Secrets Manager ARN for the least-privilege application database user.',
    });
  }
}
