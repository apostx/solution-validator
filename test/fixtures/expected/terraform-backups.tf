terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

variable "backup_vault_name" {
  type        = string
  description = "The AWS Backup vault that backup plans store recovery points in."
}

variable "backup_role_arn" {
  type        = string
  description = "The IAM role AWS Backup uses to back up the selected resources."
}

resource "aws_vpc" "vpc" {
  cidr_block = "10.0.0.0/16"
  region     = "eu-central-1"
}

resource "aws_subnet" "private-a" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-central-1a"
}

resource "aws_subnet" "private-b" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "eu-central-1b"
}

resource "aws_route_table" "private-rt" {
  vpc_id = aws_vpc.vpc.id
}

resource "aws_route_table_association" "private-rt_association_private-a" {
  subnet_id      = aws_subnet.private-a.id
  route_table_id = aws_route_table.private-rt.id
}

resource "aws_route_table_association" "private-rt_association_private-b" {
  subnet_id      = aws_subnet.private-b.id
  route_table_id = aws_route_table.private-rt.id
}

resource "aws_vpc_endpoint" "ddb-endpoint" {
  vpc_id            = aws_vpc.vpc.id
  vpc_endpoint_type = "Gateway"
}

resource "aws_vpc_endpoint" "s3-endpoint" {
  vpc_id            = aws_vpc.vpc.id
  vpc_endpoint_type = "Gateway"
}

resource "aws_lambda_function" "worker" {
  function_name = "worker"
  region        = "eu-central-1"

  vpc_config {
    subnet_ids         = [aws_subnet.private-a.id, aws_subnet.private-b.id]
    security_group_ids = [aws_security_group.worker-sg.id]
  }
}

resource "aws_security_group" "worker-sg" {
  name   = "worker-sg"
  vpc_id = aws_vpc.vpc.id

  egress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.db-sg.id]
  }

  egress {
    from_port       = 2049
    to_port         = 2049
    protocol        = "tcp"
    security_groups = [aws_security_group.shared-sg.id]
  }

  egress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_db_instance" "db" {
  identifier              = "db"
  engine                  = "postgres"
  multi_az                = true
  publicly_accessible     = false
  vpc_security_group_ids  = [aws_security_group.db-sg.id]
  storage_encrypted       = true
  backup_retention_period = 7
}

resource "aws_security_group" "db-sg" {
  name   = "db-sg"
  vpc_id = aws_vpc.vpc.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.worker-sg.id]
  }
}

resource "aws_efs_file_system" "shared" {
  creation_token = "shared"
  encrypted      = true
}

resource "aws_efs_backup_policy" "shared_backup_policy" {
  file_system_id = aws_efs_file_system.shared.id

  backup_policy {
    status = "ENABLED"
  }
}

resource "aws_security_group" "shared-sg" {
  name   = "shared-sg"
  vpc_id = aws_vpc.vpc.id

  ingress {
    from_port       = 2049
    to_port         = 2049
    protocol        = "tcp"
    security_groups = [aws_security_group.worker-sg.id]
  }
}

resource "aws_dynamodb_table" "orders" {
  name   = "orders"
  region = "eu-central-1"

  point_in_time_recovery {
    enabled                 = true
    recovery_period_in_days = 35
  }
}

resource "aws_dynamodb_table" "sessions" {
  name   = "sessions"
  region = "eu-central-1"

  point_in_time_recovery {
    enabled = false
  }
}

resource "aws_s3_bucket" "uploads" {
  bucket = "uploads"
  region = "eu-central-1"
}

resource "aws_s3_bucket_public_access_block" "uploads_public_access" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "logs" {
  bucket = "logs"
  region = "eu-central-1"
}

resource "aws_s3_bucket_public_access_block" "logs_public_access" {
  bucket                  = aws_s3_bucket.logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_backup_plan" "nightly" {
  name = "nightly"

  rule {
    rule_name                = "nightly"
    target_vault_name        = var.backup_vault_name
    enable_continuous_backup = false

    lifecycle {
      delete_after = 90
    }
  }
}

resource "aws_backup_selection" "nightly_selection" {
  name         = "nightly"
  plan_id      = aws_backup_plan.nightly.id
  iam_role_arn = var.backup_role_arn
  resources    = [aws_db_instance.db.arn, aws_s3_bucket.uploads.arn]
}
