terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

variable "route53_zone_id" {
  type        = string
  description = "The id of the Route 53 hosted zone that holds the DNS records."
}

resource "aws_route53_record" "dns-app" {
  zone_id = var.route53_zone_id
  name    = "shop.example.com"
  type    = "A"
}

resource "aws_route53_record" "dns-www" {
  zone_id = var.route53_zone_id
  name    = "www.example.com"
  type    = "A"
}

resource "aws_route53_record" "dns-api" {
  zone_id = var.route53_zone_id
  name    = "api.example.com"
  type    = "A"
}

resource "aws_s3_bucket" "site" {
  bucket = "site"
  region = "us-east-1"
}

resource "aws_s3_bucket_public_access_block" "site_public_access" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_apigatewayv2_api" "api" {
  name          = "api"
  protocol_type = "HTTP"
  region        = "eu-central-1"
}

resource "aws_lambda_function" "orders-fn" {
  function_name = "orders-fn"
  region        = "eu-central-1"
}

resource "aws_vpc" "vpc-eu" {
  cidr_block = "10.0.0.0/16"
  region     = "eu-central-1"
}

resource "aws_subnet" "public-eu-a" {
  vpc_id            = aws_vpc.vpc-eu.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-central-1a"
}

resource "aws_subnet" "public-eu-b" {
  vpc_id            = aws_vpc.vpc-eu.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "eu-central-1b"
}

resource "aws_internet_gateway" "igw-eu" {
  vpc_id = aws_vpc.vpc-eu.id
}

resource "aws_route_table" "public-rt-eu" {
  vpc_id = aws_vpc.vpc-eu.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw-eu.id
  }
}

resource "aws_route_table_association" "public-rt-eu_association_public-eu-a" {
  subnet_id      = aws_subnet.public-eu-a.id
  route_table_id = aws_route_table.public-rt-eu.id
}

resource "aws_route_table_association" "public-rt-eu_association_public-eu-b" {
  subnet_id      = aws_subnet.public-eu-b.id
  route_table_id = aws_route_table.public-rt-eu.id
}

resource "aws_lb" "alb-eu" {
  name               = "alb-eu"
  load_balancer_type = "application"
  internal           = false
  subnets            = [aws_subnet.public-eu-a.id, aws_subnet.public-eu-b.id]
  security_groups    = [aws_security_group.alb-sg-eu.id]
}

resource "aws_security_group" "alb-sg-eu" {
  name   = "alb-sg-eu"
  vpc_id = aws_vpc.vpc-eu.id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.app-sg-eu.id]
  }
}

resource "aws_autoscaling_group" "app-eu" {
  name                = "app-eu"
  vpc_zone_identifier = [aws_subnet.public-eu-a.id, aws_subnet.public-eu-b.id]
  desired_capacity    = 2
}

resource "aws_security_group" "app-sg-eu" {
  name   = "app-sg-eu"
  vpc_id = aws_vpc.vpc-eu.id

  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.alb-sg-eu.id]
  }
}

resource "aws_vpc" "vpc-us" {
  cidr_block = "10.1.0.0/16"
  region     = "us-east-1"
}

resource "aws_subnet" "public-us-a" {
  vpc_id            = aws_vpc.vpc-us.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "us-east-1a"
}

resource "aws_subnet" "public-us-b" {
  vpc_id            = aws_vpc.vpc-us.id
  cidr_block        = "10.1.2.0/24"
  availability_zone = "us-east-1b"
}

resource "aws_internet_gateway" "igw-us" {
  vpc_id = aws_vpc.vpc-us.id
}

resource "aws_route_table" "public-rt-us" {
  vpc_id = aws_vpc.vpc-us.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw-us.id
  }
}

resource "aws_route_table_association" "public-rt-us_association_public-us-a" {
  subnet_id      = aws_subnet.public-us-a.id
  route_table_id = aws_route_table.public-rt-us.id
}

resource "aws_route_table_association" "public-rt-us_association_public-us-b" {
  subnet_id      = aws_subnet.public-us-b.id
  route_table_id = aws_route_table.public-rt-us.id
}

resource "aws_lb" "alb-us" {
  name               = "alb-us"
  load_balancer_type = "application"
  internal           = false
  subnets            = [aws_subnet.public-us-a.id, aws_subnet.public-us-b.id]
  security_groups    = [aws_security_group.alb-sg-us.id]
}

resource "aws_security_group" "alb-sg-us" {
  name   = "alb-sg-us"
  vpc_id = aws_vpc.vpc-us.id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.app-sg-us.id]
  }
}

resource "aws_autoscaling_group" "app-us" {
  name                = "app-us"
  vpc_zone_identifier = [aws_subnet.public-us-a.id, aws_subnet.public-us-b.id]
  desired_capacity    = 2
}

resource "aws_security_group" "app-sg-us" {
  name   = "app-sg-us"
  vpc_id = aws_vpc.vpc-us.id

  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.alb-sg-us.id]
  }
}
