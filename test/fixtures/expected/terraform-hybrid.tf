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

resource "aws_route_table" "app-routes" {
  vpc_id = aws_vpc.app-vpc.id

  route {
    cidr_block = "192.168.0.0/16"
    gateway_id = aws_vpn_gateway.vgw.id
  }
}

resource "aws_route_table_association" "app-routes_association_app-subnet" {
  subnet_id      = aws_subnet.app-subnet.id
  route_table_id = aws_route_table.app-routes.id
}

resource "aws_vpn_gateway" "vgw" {
  vpc_id = aws_vpc.app-vpc.id
}

resource "aws_customer_gateway" "vpn" {
  bgp_asn    = 65000
  ip_address = "203.0.113.10"
  type       = "ipsec.1"
}

resource "aws_vpn_connection" "vpn_connection" {
  customer_gateway_id = aws_customer_gateway.vpn.id
  vpn_gateway_id      = aws_vpn_gateway.vgw.id
  type                = "ipsec.1"
}
