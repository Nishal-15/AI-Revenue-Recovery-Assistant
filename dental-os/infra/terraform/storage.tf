# ───────────────────────────── Clinical file bucket ─────────────────────────────
resource "aws_s3_bucket" "medical" {
  bucket        = "aesthetiq-${var.environment}-medical"
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "medical" {
  bucket                  = aws_s3_bucket.medical.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "medical" {
  bucket = aws_s3_bucket.medical.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_versioning" "medical" {
  bucket = aws_s3_bucket.medical.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "medical" {
  bucket = aws_s3_bucket.medical.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.data.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "medical" {
  bucket = aws_s3_bucket.medical.id
  rule {
    id     = "tiering"
    status = "Enabled"
    filter {}
    transition {
      days          = 90
      storage_class = "INTELLIGENT_TIERING"
    }
    noncurrent_version_expiration { noncurrent_days = 90 }
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}

resource "aws_s3_bucket_cors_configuration" "medical" {
  bucket = aws_s3_bucket.medical.id
  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["https://${var.domain}"]
    allowed_headers = ["*"]
    max_age_seconds = 300
  }
}

# Deny any non-TLS access, and deny reads of objects GuardDuty hasn't cleared.
resource "aws_s3_bucket_policy" "medical" {
  bucket = aws_s3_bucket.medical.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.medical.arn, "${aws_s3_bucket.medical.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
      {
        Sid       = "DenyUnscannedReads"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.medical.arn}/*"
        Condition = {
          StringNotEquals = { "s3:ExistingObjectTag/GuardDutyMalwareScanStatus" = "NO_THREATS_FOUND" }
          ArnNotEquals    = { "aws:PrincipalArn" = aws_iam_role.guardduty_malware.arn }
        }
      },
    ]
  })
}

# ───────────────────────────── Malware Protection for S3 ─────────────────────────────
resource "aws_iam_role" "guardduty_malware" {
  name_prefix = "aq-gd-malware-"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "malware-protection-plan.guardduty.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy" "guardduty_malware" {
  role = aws_iam_role.guardduty_malware.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObjectTagging", "s3:GetObjectTagging", "s3:PutObjectVersionTagging"], Resource = "${aws_s3_bucket.medical.arn}/*" },
      { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketNotification", "s3:PutBucketNotification"], Resource = aws_s3_bucket.medical.arn },
      { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = aws_kms_key.data.arn },
      { Effect = "Allow", Action = ["events:PutRule", "events:DeleteRule", "events:PutTargets", "events:RemoveTargets", "events:DescribeRule"], Resource = "*" },
    ]
  })
}

resource "aws_guardduty_malware_protection_plan" "medical" {
  role = aws_iam_role.guardduty_malware.arn
  protected_resource {
    s3_bucket { bucket_name = aws_s3_bucket.medical.id }
  }
  actions {
    tagging { status = "ENABLED" }
  }
}

# Scan results → EventBridge → Lambda relay → API /files/scan-result (HMAC-signed).
resource "aws_cloudwatch_event_rule" "malware_scan" {
  name = "aq-malware-scan-result"
  event_pattern = jsonencode({
    source        = ["aws.guardduty"]
    "detail-type" = ["GuardDuty Malware Protection Object Scan Result"]
  })
}

data "archive_file" "scan_relay" {
  type        = "zip"
  source_file = "${path.module}/../lambda/scan-relay/index.mjs"
  output_path = "${path.module}/.build/scan-relay.zip"
}

resource "aws_iam_role" "scan_relay" {
  name_prefix = "aq-scan-relay-"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
  managed_policy_arns = ["arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"]
  inline_policy {
    name = "secret"
    policy = jsonencode({
      Version   = "2012-10-17"
      Statement = [
        { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.app["MALWARE_WEBHOOK_SECRET"].arn },
        { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.data.arn },
      ]
    })
  }
}

resource "aws_lambda_function" "scan_relay" {
  function_name    = "aesthetiq-${var.environment}-scan-relay"
  role             = aws_iam_role.scan_relay.arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  filename         = data.archive_file.scan_relay.output_path
  source_code_hash = data.archive_file.scan_relay.output_base64sha256
  timeout          = 15
  environment {
    variables = {
      API_URL    = "https://${var.domain}/api/v1/files/scan-result"
      SECRET_ARN = aws_secretsmanager_secret.app["MALWARE_WEBHOOK_SECRET"].arn
    }
  }
}

resource "aws_cloudwatch_event_target" "malware_scan" {
  rule = aws_cloudwatch_event_rule.malware_scan.name
  arn  = aws_lambda_function.scan_relay.arn
}

resource "aws_lambda_permission" "events" {
  statement_id  = "AllowEventBridge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.scan_relay.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.malware_scan.arn
}

resource "aws_guardduty_detector" "main" {
  enable = true
}

# ───────────────────────────── Container registry ─────────────────────────────
resource "aws_ecr_repository" "repo" {
  for_each             = toset(["web", "api"])
  name                 = "aesthetiq/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.data.arn
  }
}

resource "aws_ecr_lifecycle_policy" "repo" {
  for_each   = aws_ecr_repository.repo
  repository = each.value.name
  policy = jsonencode({
    rules = [{ rulePriority = 1, description = "keep last 30", selection = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }, action = { type = "expire" } }]
  })
}
