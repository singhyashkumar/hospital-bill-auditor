import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import { Construct } from 'constructs';

export interface CheckMyBillNetworkStackProps extends cdk.StackProps {
  stage: string;
}

/**
 * Creates only the private network foundation. The Aurora database is created
 * separately through AWS Aurora Express configuration so it qualifies for the
 * current Free Plan database offer.
 */
export class CheckMyBillNetworkStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly applicationSecurityGroup: ec2.SecurityGroup;
  public readonly databaseSecurityGroup: ec2.SecurityGroup;
  public readonly databaseSubnetGroup: rds.SubnetGroup;

  constructor(scope: Construct, id: string, props: CheckMyBillNetworkStackProps) {
    super(scope, id, props);

    const appName = 'checkmybill';
    const stage = props.stage;

    this.vpc = new ec2.Vpc(this, 'BackendVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'PrivateIsolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
      enableDnsSupport: true,
      enableDnsHostnames: true,
    });

    this.applicationSecurityGroup = new ec2.SecurityGroup(this, 'ApplicationSecurityGroup', {
      vpc: this.vpc,
      description: 'CheckMyBill Lambda functions may connect only to the PostgreSQL security group.',
      allowAllOutbound: false,
    });

    this.databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc: this.vpc,
      description: 'Private Aurora PostgreSQL accepts traffic only from CheckMyBill Lambda functions.',
      allowAllOutbound: false,
    });

    this.applicationSecurityGroup.addEgressRule(
      this.databaseSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow the backend Lambda functions to reach PostgreSQL.',
    );
    this.databaseSecurityGroup.addIngressRule(
      this.applicationSecurityGroup,
      ec2.Port.tcp(5432),
      'Allow PostgreSQL connections only from the backend Lambda security group.',
    );

    this.databaseSubnetGroup = new rds.SubnetGroup(this, 'DatabaseSubnetGroup', {
      subnetGroupName: `${appName}-${stage}-private-subnets`,
      description: 'Private isolated subnets for CheckMyBill Aurora PostgreSQL.',
      vpc: this.vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
      },
    });

    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      description: 'Choose this VPC when creating the Aurora PostgreSQL Express cluster.',
    });
    new cdk.CfnOutput(this, 'DatabaseSubnetGroupName', {
      value: this.databaseSubnetGroup.subnetGroupName,
      description: 'Choose this DB subnet group for the Aurora Express cluster.',
    });
    new cdk.CfnOutput(this, 'DatabaseSecurityGroupId', {
      value: this.databaseSecurityGroup.securityGroupId,
      description: 'Choose this security group for Aurora. It allows only backend Lambda traffic.',
    });
    new cdk.CfnOutput(this, 'ApplicationSecurityGroupId', {
      value: this.applicationSecurityGroup.securityGroupId,
      description: 'Security group attached to the CheckMyBill backend Lambda functions.',
    });
    new cdk.CfnOutput(this, 'PrivateSubnetIds', {
      value: cdk.Fn.join(',', this.vpc.isolatedSubnets.map((subnet) => subnet.subnetId)),
      description: 'Private isolated subnet IDs included in the DB subnet group.',
    });
  }
}
