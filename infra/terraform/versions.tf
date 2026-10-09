terraform {
  required_version = ">= 1.7.0"
  required_providers {
    aws        = { source = "hashicorp/aws", version = "~> 5.80" }
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 4.48" }
    random     = { source = "hashicorp/random", version = "~> 3.6" }
    archive    = { source = "hashicorp/archive", version = "~> 2.6" }
  }

  # State: encrypted, versioned S3 bucket with DynamoDB locking (created once, out of band).
  backend "s3" {
    bucket         = "aesthetiq-terraform-state"
    key            = "prod/terraform.tfstate"
    region         = "ap-south-1"
    encrypt        = true
    dynamodb_table = "aesthetiq-terraform-locks"
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project     = "aesthetiq-foundation"
      Environment = var.environment
      DataClass   = "PHI"
      ManagedBy   = "terraform"
    }
  }
}

# Disaster-recovery region for cross-region backup copies (Hyderabad ↔ Mumbai).
provider "aws" {
  alias  = "dr"
  region = var.dr_region
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}
