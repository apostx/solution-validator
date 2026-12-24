terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

resource "aws_vpc" "vpc" {
  cidr_block = "10.2.0.0/16"
}

resource "aws_subnet" "public-a" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.2.1.0/24"
  availability_zone = "eu-central-1a"
}

resource "aws_subnet" "public-b" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.2.2.0/24"
  availability_zone = "eu-central-1b"
}

resource "aws_subnet" "private-a" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.2.11.0/24"
  availability_zone = "eu-central-1a"
}

resource "aws_subnet" "private-b" {
  vpc_id            = aws_vpc.vpc.id
  cidr_block        = "10.2.12.0/24"
  availability_zone = "eu-central-1b"
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.vpc.id
}

resource "aws_route_table" "public-rt" {
  vpc_id = aws_vpc.vpc.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}

resource "aws_route_table_association" "public-rt_association_public-a" {
  subnet_id      = aws_subnet.public-a.id
  route_table_id = aws_route_table.public-rt.id
}

resource "aws_route_table_association" "public-rt_association_public-b" {
  subnet_id      = aws_subnet.public-b.id
  route_table_id = aws_route_table.public-rt.id
}

resource "aws_lb" "alb" {
  name               = "alb"
  load_balancer_type = "application"
  internal           = false
  subnets            = [aws_subnet.public-a.id, aws_subnet.public-b.id]
  security_groups    = [aws_security_group.alb-sg.id]
}

resource "aws_ecs_service" "web" {
  name          = "web"
  launch_type   = "FARGATE"
  desired_count = 4

  network_configuration {
    subnets          = [aws_subnet.private-a.id, aws_subnet.private-b.id]
    security_groups  = [aws_security_group.web-sg.id]
    assign_public_ip = false
  }
}

resource "aws_elasticache_cluster" "sessions" {
  cluster_id         = "sessions"
  engine             = "redis"
  security_group_ids = [aws_security_group.data-sg.id]
}

resource "aws_dax_cluster" "orders-cache" {
  cluster_name       = "orders-cache"
  replication_factor = 3
  security_group_ids = [aws_security_group.data-sg.id]
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"
}

resource "aws_efs_file_system" "uploads" {
  creation_token = "uploads"
}

resource "aws_efs_backup_policy" "uploads_backup_policy" {
  file_system_id = aws_efs_file_system.uploads.id

  backup_policy {
    status = "DISABLED"
  }
}

resource "aws_vpc_endpoint" "ddb-endpoint" {
  vpc_id            = aws_vpc.vpc.id
  vpc_endpoint_type = "Gateway"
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

resource "aws_security_group" "alb-sg" {
  name   = "alb-sg"
  vpc_id = aws_vpc.vpc.id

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
    security_groups = [aws_security_group.web-sg.id]
  }
}

resource "aws_security_group" "web-sg" {
  name   = "web-sg"
  vpc_id = aws_vpc.vpc.id

  ingress {
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.alb-sg.id]
  }

  egress {
    from_port       = 0
    to_port         = 0
    protocol        = "-1"
    security_groups = [aws_security_group.data-sg.id]
  }
}

resource "aws_security_group" "data-sg" {
  name   = "data-sg"
  vpc_id = aws_vpc.vpc.id

  ingress {
    from_port       = 0
    to_port         = 0
    protocol        = "-1"
    security_groups = [aws_security_group.web-sg.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
