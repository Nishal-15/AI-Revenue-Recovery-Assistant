# ───────────────────────────── Backups & disaster recovery ─────────────────────────────
# RPO ≤ 5 min (RDS PITR) for the database; daily snapshots copied cross-region for regional DR.
# RTO target 4 h: restore RDS from the DR copy, re-point DNS at a standby stack (runbook in docs/07).

resource "aws_kms_key" "dr" {
  provider            = aws.dr
  description         = "aesthetiq DR backup vault"
  enable_key_rotation = true
}

resource "aws_backup_vault" "primary" {
  name        = "aesthetiq-${var.environment}"
  kms_key_arn = aws_kms_key.data.arn
}

resource "aws_backup_vault" "dr" {
  provider    = aws.dr
  name        = "aesthetiq-${var.environment}-dr"
  kms_key_arn = aws_kms_key.dr.arn
}

# Vault lock: backups cannot be deleted early, even by an administrator (ransomware protection).
resource "aws_backup_vault_lock_configuration" "primary" {
  backup_vault_name   = aws_backup_vault.primary.name
  min_retention_days  = 35
  max_retention_days  = 400
  changeable_for_days = 3
}

resource "aws_backup_plan" "main" {
  name = "aesthetiq-${var.environment}"

  rule {
    rule_name         = "daily"
    target_vault_name = aws_backup_vault.primary.name
    schedule          = "cron(30 20 * * ? *)" # 02:00 IST
    lifecycle { delete_after = 35 }
    copy_action {
      destination_vault_arn = aws_backup_vault.dr.arn
      lifecycle { delete_after = 35 }
    }
  }

  rule {
    rule_name         = "monthly"
    target_vault_name = aws_backup_vault.primary.name
    schedule          = "cron(0 21 1 * ? *)"
    lifecycle {
      cold_storage_after = 30
      delete_after       = 365
    }
    copy_action {
      destination_vault_arn = aws_backup_vault.dr.arn
      lifecycle {
        cold_storage_after = 30
        delete_after       = 365
      }
    }
  }
}

resource "aws_iam_role" "backup" {
  name_prefix = "aq-backup-"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "backup.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
  managed_policy_arns = [
    "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup",
    "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores",
    "arn:aws:iam::aws:policy/AWSBackupServiceRolePolicyForS3Backup",
    "arn:aws:iam::aws:policy/AWSBackupServiceRolePolicyForS3Restore",
  ]
}

resource "aws_backup_selection" "main" {
  name         = "phi-stores"
  plan_id      = aws_backup_plan.main.id
  iam_role_arn = aws_iam_role.backup.arn
  resources    = [aws_db_instance.main.arn, aws_s3_bucket.medical.arn]
}
