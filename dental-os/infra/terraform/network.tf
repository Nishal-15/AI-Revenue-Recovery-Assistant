# Three-tier VPC across 3 AZs: public (ALB only), private-app (ECS), isolated-data (RDS, Redis).
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.16"

  name = "aesthetiq-${var.environment}"
  cidr = "10.40.0.0/16"
  azs  = ["${var.region}a", "${var.region}b", "${var.region}c"]

  public_subnets   = ["10.40.0.0/24", "10.40.1.0/24", "10.40.2.0/24"]
  private_subnets  = ["10.40.10.0/23", "10.40.12.0/23", "10.40.14.0/23"]
  database_subnets = ["10.40.20.0/24", "10.40.21.0/24", "10.40.22.0/24"]

  create_database_subnet_group           = true
  create_database_internet_gateway_route = false
  enable_nat_gateway                     = true
  one_nat_gateway_per_az                 = true
  enable_dns_hostnames                   = true

  enable_flow_log                      = true
  create_flow_log_cloudwatch_log_group = true
  create_flow_log_cloudwatch_iam_role  = true
  flow_log_max_aggregation_interval    = 60
}

# Interface endpoints keep AWS API traffic (S3, Secrets Manager, ECR, logs) off the internet.
module "endpoints" {
  source  = "terraform-aws-modules/vpc/aws//modules/vpc-endpoints"
  version = "~> 5.16"

  vpc_id             = module.vpc.vpc_id
  security_group_ids = [aws_security_group.endpoints.id]
  endpoints = {
    s3             = { service = "s3", service_type = "Gateway", route_table_ids = module.vpc.private_route_table_ids }
    secretsmanager = { service = "secretsmanager", private_dns_enabled = true, subnet_ids = module.vpc.private_subnets }
    ecr_api        = { service = "ecr.api", private_dns_enabled = true, subnet_ids = module.vpc.private_subnets }
    ecr_dkr        = { service = "ecr.dkr", private_dns_enabled = true, subnet_ids = module.vpc.private_subnets }
    logs           = { service = "logs", private_dns_enabled = true, subnet_ids = module.vpc.private_subnets }
    kms            = { service = "kms", private_dns_enabled = true, subnet_ids = module.vpc.private_subnets }
  }
}

# ───────────────────────────── Security groups ─────────────────────────────
data "cloudflare_ip_ranges" "cf" {}

# The ALB accepts HTTPS only from Cloudflare — the origin is never directly reachable.
resource "aws_security_group" "alb" {
  name_prefix = "aq-alb-"
  vpc_id      = module.vpc.vpc_id
  ingress {
    description = "HTTPS from Cloudflare"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = data.cloudflare_ip_ranges.cf.ipv4_cidr_blocks
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [module.vpc.vpc_cidr_block]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_security_group" "app" {
  name_prefix = "aq-app-"
  vpc_id      = module.vpc.vpc_id
  ingress {
    description     = "From ALB"
    from_port       = 3000
    to_port         = 4000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    description = "HTTPS egress (WhatsApp, SMS, email, Razorpay, Anthropic APIs)"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    description = "Data tier"
    from_port   = 5432
    to_port     = 6379
    protocol    = "tcp"
    cidr_blocks = module.vpc.database_subnets_cidr_blocks
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_security_group" "data" {
  name_prefix = "aq-data-"
  vpc_id      = module.vpc.vpc_id
  ingress {
    description     = "Postgres from app"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
  ingress {
    description     = "Redis from app"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_security_group" "endpoints" {
  name_prefix = "aq-vpce-"
  vpc_id      = module.vpc.vpc_id
  ingress {
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }
}
