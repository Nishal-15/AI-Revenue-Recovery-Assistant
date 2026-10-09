# ───────────────────────────── Secrets ─────────────────────────────
# Values are written once by an operator (`aws secretsmanager put-secret-value`) — never in state.
locals {
  secret_names = [
    "JWT_ACCESS_SECRET", "JWT_MFA_SECRET", "FIELD_ENCRYPTION_KEY", "DATABASE_URL", "REDIS_URL",
    "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN", "MSG91_AUTH_KEY",
    "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "MALWARE_WEBHOOK_SECRET",
  ]
  plain_env = {
    NODE_ENV                = "production"
    APP_URL                 = "https://${var.domain}"
    API_URL                 = "https://${var.domain}"
    CORS_ORIGINS            = "https://${var.domain}"
    TRUST_PROXY_HOPS        = "2"
    S3_REGION               = var.region
    S3_BUCKET               = aws_s3_bucket.medical.id
    S3_KMS_KEY_ID           = aws_kms_key.data.arn
    MALWARE_SCAN_MODE       = "external"
    EMAIL_PROVIDER          = "ses"
    SMS_PROVIDER            = "msg91"
    NOTIFICATIONS_DRY_RUN   = "false"
    AI_RECEPTIONIST_ENABLED = "true"
    AI_MODEL                = "claude-opus-5-5"
    CLINIC_TIMEZONE         = "Asia/Kolkata"
    APP_VERSION             = var.image_tag
  }
}

resource "aws_secretsmanager_secret" "app" {
  for_each   = toset(local.secret_names)
  name       = "aesthetiq/${var.environment}/${each.key}"
  kms_key_id = aws_kms_key.data.arn
}

# ───────────────────────────── IAM ─────────────────────────────
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "task_execution" {
  name_prefix        = "aq-exec-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  managed_policy_arns = ["arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"]
  inline_policy {
    name = "secrets"
    policy = jsonencode({
      Version = "2012-10-17"
      Statement = [
        { Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [for s in aws_secretsmanager_secret.app : s.arn] },
        { Effect = "Allow", Action = ["kms:Decrypt"], Resource = aws_kms_key.data.arn },
      ]
    })
  }
}

# Least-privilege runtime role: only this bucket, only SES send, nothing else.
resource "aws_iam_role" "task_api" {
  name_prefix        = "aq-api-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  inline_policy {
    name = "runtime"
    policy = jsonencode({
      Version = "2012-10-17"
      Statement = [
        { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:GetObjectTagging"], Resource = "${aws_s3_bucket.medical.arn}/patients/*" },
        { Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"], Resource = aws_kms_key.data.arn },
        { Effect = "Allow", Action = ["ses:SendEmail"], Resource = "*", Condition = { StringEquals = { "ses:FromAddress" = "care@${var.domain}" } } },
      ]
    })
  }
}

# ───────────────────────────── ECS (Fargate) ─────────────────────────────
resource "aws_ecs_cluster" "main" {
  name = "aesthetiq-${var.environment}"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_cloudwatch_log_group" "svc" {
  for_each          = toset(["web", "api", "worker", "migrate"])
  name              = "/aesthetiq/${var.environment}/${each.key}"
  retention_in_days = 400
  kms_key_id        = aws_kms_key.data.arn
}

locals {
  services = {
    web    = { image = "${aws_ecr_repository.repo["web"].repository_url}:${var.image_tag}", port = 3000, cpu = 512, memory = 1024, command = null, count = var.web_desired_count }
    api    = { image = "${aws_ecr_repository.repo["api"].repository_url}:${var.image_tag}", port = 4000, cpu = 1024, memory = 2048, command = null, count = var.api_desired_count }
    worker = { image = "${aws_ecr_repository.repo["api"].repository_url}:${var.image_tag}", port = null, cpu = 512, memory = 1024, command = ["node", "dist/worker.js"], count = 1 }
  }
}

resource "aws_ecs_task_definition" "svc" {
  for_each                 = merge(local.services, { migrate = { image = local.services.api.image, port = null, cpu = 512, memory = 1024, command = ["npx", "prisma", "migrate", "deploy"], count = 0 } })
  family                   = "aesthetiq-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.task_api.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([merge(
    {
      name                   = each.key
      image                  = each.value.image
      essential              = true
      readonlyRootFilesystem = true
      portMappings           = each.value.port == null ? [] : [{ containerPort = each.value.port, protocol = "tcp" }]
      environment            = each.key == "web" ? [{ name = "API_INTERNAL_URL", value = "http://api.aesthetiq.internal:4000" }] : [for k, v in local.plain_env : { name = k, value = v }]
      secrets                = each.key == "web" ? [] : [for name, s in aws_secretsmanager_secret.app : { name = name, valueFrom = s.arn }]
      # writable scratch: /tmp everywhere, plus Next.js' image/ISR cache for the web tier
      mountPoints = concat(
        [{ sourceVolume = "tmp", containerPath = "/tmp" }],
        each.key == "web" ? [{ sourceVolume = "next-cache", containerPath = "/app/apps/web/.next/cache" }] : [],
      )
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.svc[each.key].name
          awslogs-region        = var.region
          awslogs-stream-prefix = each.key
        }
      }
    },
    each.value.command == null ? {} : { command = each.value.command },
  )])
  volume { name = "tmp" }
  volume { name = "next-cache" }
}

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name = "aesthetiq.internal"
  vpc  = module.vpc.vpc_id
}

resource "aws_service_discovery_service" "api" {
  name = "api"
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.internal.id
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

resource "aws_ecs_service" "svc" {
  for_each               = local.services
  name                   = each.key
  cluster                = aws_ecs_cluster.main.id
  task_definition        = aws_ecs_task_definition.svc[each.key].arn
  desired_count          = each.value.count
  launch_type            = "FARGATE"
  enable_execute_command = false
  propagate_tags         = "SERVICE"

  network_configuration {
    subnets         = module.vpc.private_subnets
    security_groups = [aws_security_group.app.id]
  }

  dynamic "load_balancer" {
    for_each = each.value.port == null ? [] : [1]
    content {
      target_group_arn = aws_lb_target_group.svc[each.key].arn
      container_name   = each.key
      container_port   = each.value.port
    }
  }

  dynamic "service_registries" {
    for_each = each.key == "api" ? [1] : []
    content { registry_arn = aws_service_discovery_service.api.arn }
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
}

resource "aws_appautoscaling_target" "svc" {
  for_each           = { for k, v in local.services : k => v if k != "worker" }
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.svc[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.count
  max_capacity       = each.value.count * 4
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = aws_appautoscaling_target.svc
  name               = "cpu-target"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = each.value.service_namespace
  resource_id        = each.value.resource_id
  scalable_dimension = each.value.scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}

# ───────────────────────────── Load balancer ─────────────────────────────
resource "aws_lb" "main" {
  name                       = "aesthetiq-${var.environment}"
  load_balancer_type         = "application"
  subnets                    = module.vpc.public_subnets
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
  enable_deletion_protection = true
  idle_timeout               = 3600 # admin SSE feed
}

resource "aws_lb_target_group" "svc" {
  for_each    = { for k, v in local.services : k => v if v.port != null }
  name        = "aq-${each.key}"
  port        = each.value.port
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = module.vpc.vpc_id
  health_check {
    path    = each.key == "api" ? "/api/v1/health/ready" : "/robots.txt"
    matcher = "200"
  }
  deregistration_delay = 30
}

resource "aws_acm_certificate" "origin" {
  domain_name       = var.domain
  validation_method = "DNS"
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate.origin.arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.svc["web"].arn
  }
}

resource "aws_lb_listener_rule" "api" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.svc["api"].arn
  }
  condition {
    path_pattern { values = ["/api/*"] }
  }
}
