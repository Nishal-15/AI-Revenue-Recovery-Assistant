variable "environment" {
  type    = string
  default = "prod"
}

variable "region" {
  description = "Primary region — Mumbai keeps patient data in India (DPDP data-localisation preference)."
  type        = string
  default     = "ap-south-1"
}

variable "dr_region" {
  description = "Disaster-recovery region for backup copies (Hyderabad)."
  type        = string
  default     = "ap-south-2"
}

variable "domain" {
  type    = string
  default = "aesthetiq.example"
}

variable "cloudflare_zone_id" {
  type = string
}

variable "cloudflare_api_token" {
  type      = string
  sensitive = true
}

variable "image_tag" {
  description = "Container image tag (git SHA) deployed by CI."
  type        = string
}

variable "db_instance_class" {
  type    = string
  default = "db.r7g.large"
}

variable "redis_node_type" {
  type    = string
  default = "cache.r7g.large"
}

variable "api_desired_count" {
  type    = number
  default = 2
}

variable "web_desired_count" {
  type    = number
  default = 2
}

variable "alert_email" {
  type = string
}
