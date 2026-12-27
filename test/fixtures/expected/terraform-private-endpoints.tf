terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

resource "aws_vpc" "vpc" {
  cidr_block = "10.0.0.0/16"
  region     = "eu-west-1"
}

resource "aws_subnet" "private-a" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-west-1a"
}

resource "aws_subnet" "private-b" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "eu-west-1b"
}

resource "aws_lambda_function" "worker" {
  function_name = "worker"

  vpc_config {
    subnet_ids         = [aws_subnet.private-a.id, aws_subnet.private-b.id]
    security_group_ids = [aws_security_group.worker-sg.id]
  }
}

resource "aws_kms_key" "key" {
  description = "key"
}

resource "aws_sqs_queue" "jobs" {
  name              = "jobs"
  kms_master_key_id = aws_kms_key.key.id
}

resource "aws_vpc_endpoint" "sqs-endpoint" {
  vpc_endpoint_type   = "Interface"
  subnet_ids          = [aws_subnet.private-a.id, aws_subnet.private-b.id]
  security_group_ids  = [aws_security_group.endpoint-sg.id]
  private_dns_enabled = true
}

resource "aws_vpc_endpoint" "kms-endpoint" {
  vpc_endpoint_type   = "Interface"
  subnet_ids          = [aws_subnet.private-a.id]
  security_group_ids  = [aws_security_group.endpoint-sg.id]
  private_dns_enabled = true
}

resource "aws_security_group" "endpoint-sg" {
  name   = "endpoint-sg"
  vpc_id = aws_vpc.vpc.id
}

resource "aws_security_group" "worker-sg" {
  name   = "worker-sg"
  vpc_id = aws_vpc.vpc.id
}
