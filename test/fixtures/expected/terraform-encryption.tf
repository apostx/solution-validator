terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

resource "aws_apigatewayv2_api" "api" {
  name          = "api"
  protocol_type = "HTTP"
}

resource "aws_lambda_function" "handler" {
  function_name = "handler"
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"

  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.data-key.arn
  }
}

resource "aws_secretsmanager_secret" "db-credentials" {
  name       = "db-credentials"
  kms_key_id = aws_kms_key.data-key.arn
}

resource "aws_sqs_queue" "audit" {
  name              = "audit"
  kms_master_key_id = aws_kms_key.data-key.id
}

resource "aws_lambda_function" "reporter" {
  function_name = "reporter"
}

resource "aws_s3_bucket" "reports" {
  bucket = "reports"
}

resource "aws_s3_bucket_public_access_block" "reports_public_access" {
  bucket                  = aws_s3_bucket.reports.id
  block_public_acls       = false
  block_public_policy     = false
  ignore_public_acls      = false
  restrict_public_buckets = false
}

resource "aws_s3_bucket_server_side_encryption_configuration" "reports_encryption" {
  bucket = aws_s3_bucket.reports.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.data-key.arn
    }
  }
}

resource "aws_kms_key" "data-key" {
  description         = "data-key"
  enable_key_rotation = true
}
