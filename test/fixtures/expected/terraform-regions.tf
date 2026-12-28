terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

variable "ami" {
  type        = string
  description = "The machine image (AMI) of EC2 instances."
}

variable "instance_type" {
  type        = string
  description = "The EC2 instance type, for example t3.micro."
}

resource "aws_s3_bucket" "assets" {
  bucket = "assets"
  region = "eu-central-1"
}

resource "aws_s3_bucket_public_access_block" "assets_public_access" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "assets-us" {
  bucket = "assets-us"
  region = "us-east-1"
}

resource "aws_s3_bucket_public_access_block" "assets-us_public_access" {
  bucket                  = aws_s3_bucket.assets-us.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_dynamodb_table" "orders" {
  name   = "orders"
  region = "eu-central-1"

  replica {
    region_name = "us-east-1"
  }
}

resource "aws_dynamodb_table" "sessions" {
  name   = "sessions"
  region = "eu-central-1"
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

resource "aws_subnet" "private-eu-a" {
  vpc_id            = aws_vpc.vpc-eu.id
  cidr_block        = "10.0.11.0/24"
  availability_zone = "eu-central-1a"
}

resource "aws_subnet" "private-eu-b" {
  vpc_id            = aws_vpc.vpc-eu.id
  cidr_block        = "10.0.12.0/24"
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

resource "aws_route_table" "private-rt-eu" {
  vpc_id = aws_vpc.vpc-eu.id
}

resource "aws_route_table_association" "private-rt-eu_association_private-eu-a" {
  subnet_id      = aws_subnet.private-eu-a.id
  route_table_id = aws_route_table.private-rt-eu.id
}

resource "aws_route_table_association" "private-rt-eu_association_private-eu-b" {
  subnet_id      = aws_subnet.private-eu-b.id
  route_table_id = aws_route_table.private-rt-eu.id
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
  vpc_zone_identifier = [aws_subnet.private-eu-a.id, aws_subnet.private-eu-b.id]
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

  egress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.db-sg-eu.id]
  }
}

resource "aws_db_instance" "db-eu" {
  identifier             = "db-eu"
  engine                 = "postgres"
  multi_az               = true
  publicly_accessible    = false
  vpc_security_group_ids = [aws_security_group.db-sg-eu.id]
  storage_encrypted      = true
}

resource "aws_security_group" "db-sg-eu" {
  name   = "db-sg-eu"
  vpc_id = aws_vpc.vpc-eu.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app-sg-eu.id]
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

resource "aws_subnet" "private-us-a" {
  vpc_id            = aws_vpc.vpc-us.id
  cidr_block        = "10.1.11.0/24"
  availability_zone = "us-east-1a"
}

resource "aws_subnet" "private-us-b" {
  vpc_id            = aws_vpc.vpc-us.id
  cidr_block        = "10.1.12.0/24"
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

resource "aws_route_table" "private-rt-us" {
  vpc_id = aws_vpc.vpc-us.id
}

resource "aws_route_table_association" "private-rt-us_association_private-us-a" {
  subnet_id      = aws_subnet.private-us-a.id
  route_table_id = aws_route_table.private-rt-us.id
}

resource "aws_route_table_association" "private-rt-us_association_private-us-b" {
  subnet_id      = aws_subnet.private-us-b.id
  route_table_id = aws_route_table.private-rt-us.id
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
  vpc_zone_identifier = [aws_subnet.private-us-a.id, aws_subnet.private-us-b.id]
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

  egress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.db-sg-us.id]
  }
}

resource "aws_db_instance" "db-us" {
  identifier             = "db-us"
  engine                 = "postgres"
  multi_az               = false
  publicly_accessible    = false
  vpc_security_group_ids = [aws_security_group.db-sg-us.id]
  storage_encrypted      = true
  replicate_source_db    = aws_db_instance.db-eu.arn
}

resource "aws_security_group" "db-sg-us" {
  name   = "db-sg-us"
  vpc_id = aws_vpc.vpc-us.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app-sg-us.id]
  }
}

resource "aws_instance" "batch-a" {
  ami                         = var.ami
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.private-eu-a.id
  associate_public_ip_address = false
}

resource "aws_instance" "batch-b" {
  ami                         = var.ami
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.private-eu-b.id
  associate_public_ip_address = false
}
