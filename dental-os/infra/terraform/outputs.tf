output "alb_dns_name" {
  value = aws_lb.main.dns_name
}

output "ecr_repositories" {
  value = { for k, r in aws_ecr_repository.repo : k => r.repository_url }
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "migrate_task_definition" {
  value = aws_ecs_task_definition.svc["migrate"].arn
}

output "private_subnets" {
  value = module.vpc.private_subnets
}

output "app_security_group" {
  value = aws_security_group.app.id
}

output "medical_bucket" {
  value = aws_s3_bucket.medical.id
}

output "db_endpoint" {
  value     = aws_db_instance.main.address
  sensitive = true
}

output "redis_endpoint" {
  value     = aws_elasticache_replication_group.redis.primary_endpoint_address
  sensitive = true
}
