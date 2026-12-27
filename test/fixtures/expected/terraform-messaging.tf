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

resource "aws_lambda_function" "intake" {
  function_name = "intake"
}

resource "aws_sns_topic" "orders-topic" {
  name = "orders-topic"
}

resource "aws_sns_topic_subscription" "orders-topic_subscription_0" {
  topic_arn = aws_sns_topic.orders-topic.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.orders-queue.arn
}

resource "aws_sns_topic_subscription" "orders-topic_subscription_1" {
  topic_arn = aws_sns_topic.orders-topic.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.audit.arn
}

resource "aws_sqs_queue" "orders-queue" {
  name = "orders-queue"
}

resource "aws_lambda_function" "worker" {
  function_name = "worker"
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"
}

resource "aws_lambda_function" "audit" {
  function_name = "audit"
}

resource "aws_kinesis_stream" "audit-stream" {
  name = "audit-stream"

  stream_mode_details {
    stream_mode = "ON_DEMAND"
  }
}

resource "aws_kinesis_firehose_delivery_stream" "archiver" {
  name = "archiver"
}

resource "aws_s3_bucket" "archive" {
  bucket = "archive"
}

resource "aws_s3_bucket_public_access_block" "archive_public_access" {
  bucket                  = aws_s3_bucket.archive.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
