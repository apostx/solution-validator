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

resource "aws_vpc" "app-vpc" {
  cidr_block = "10.0.0.0/16"
  region     = "eu-west-1"
}

resource "aws_subnet" "app-subnet" {
  vpc_id            = aws_vpc.app-vpc.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "eu-west-1a"
}

resource "aws_instance" "app" {
  ami                         = var.ami
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.app-subnet.id
  associate_public_ip_address = false
}

resource "aws_vpc" "shared-vpc" {
  cidr_block = "10.1.0.0/16"
  region     = "eu-west-1"
}

resource "aws_subnet" "db-subnet" {
  vpc_id            = aws_vpc.shared-vpc.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "eu-west-1a"
}

resource "aws_db_instance" "db" {
  identifier             = "db"
  engine                 = "postgres"
  publicly_accessible    = false
  vpc_security_group_ids = [aws_security_group.db-sg.id]
}

resource "aws_security_group" "db-sg" {
  name   = "db-sg"
  vpc_id = aws_vpc.shared-vpc.id
}

resource "aws_vpc" "dev-vpc" {
  cidr_block = "10.2.0.0/16"
  region     = "eu-west-1"
}

resource "aws_subnet" "dev-subnet" {
  vpc_id            = aws_vpc.dev-vpc.id
  cidr_block        = "10.2.1.0/24"
  availability_zone = "eu-west-1a"
}

resource "aws_instance" "dev" {
  ami                         = var.ami
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.dev-subnet.id
  associate_public_ip_address = false
}

resource "aws_vpc_peering_connection" "app-shared" {
  vpc_id      = aws_vpc.app-vpc.id
  peer_vpc_id = aws_vpc.shared-vpc.id
  auto_accept = true
}

resource "aws_vpc_peering_connection" "dev-shared" {
  vpc_id      = aws_vpc.dev-vpc.id
  peer_vpc_id = aws_vpc.shared-vpc.id
  auto_accept = true
}

resource "aws_route_table" "app-routes" {
  vpc_id = aws_vpc.app-vpc.id

  route {
    cidr_block                = aws_vpc.shared-vpc.cidr_block
    vpc_peering_connection_id = aws_vpc_peering_connection.app-shared.id
  }
}

resource "aws_route_table_association" "app-routes_association_app-subnet" {
  subnet_id      = aws_subnet.app-subnet.id
  route_table_id = aws_route_table.app-routes.id
}

resource "aws_route_table" "shared-routes" {
  vpc_id = aws_vpc.shared-vpc.id

  route {
    cidr_block                = aws_vpc.app-vpc.cidr_block
    vpc_peering_connection_id = aws_vpc_peering_connection.app-shared.id
  }

  route {
    cidr_block                = "10.2.0.0/16"
    vpc_peering_connection_id = aws_vpc_peering_connection.dev-shared.id
  }
}

resource "aws_route_table_association" "shared-routes_association_db-subnet" {
  subnet_id      = aws_subnet.db-subnet.id
  route_table_id = aws_route_table.shared-routes.id
}

resource "aws_route_table" "dev-routes" {
  vpc_id = aws_vpc.dev-vpc.id

  route {
    cidr_block                = aws_vpc.shared-vpc.cidr_block
    vpc_peering_connection_id = aws_vpc_peering_connection.dev-shared.id
  }

  route {
    cidr_block                = aws_vpc.app-vpc.cidr_block
    vpc_peering_connection_id = aws_vpc_peering_connection.dev-shared.id
  }
}

resource "aws_route_table_association" "dev-routes_association_dev-subnet" {
  subnet_id      = aws_subnet.dev-subnet.id
  route_table_id = aws_route_table.dev-routes.id
}
