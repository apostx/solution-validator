terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {}

resource "aws_cognito_user_pool" "customers" {
  name              = "customers"
  mfa_configuration = "OPTIONAL"
}

resource "aws_apigatewayv2_api" "api" {
  name          = "api"
  protocol_type = "HTTP"
}

resource "aws_lambda_function" "orders-fn" {
  function_name = "orders-fn"
}

resource "aws_dynamodb_table" "orders" {
  name = "orders"
}

resource "aws_apigatewayv2_api" "admin-api" {
  name          = "admin-api"
  protocol_type = "HTTP"
}

resource "aws_lambda_function" "staff-check" {
  function_name = "staff-check"
}

resource "aws_lambda_function" "admin-fn" {
  function_name = "admin-fn"
}
