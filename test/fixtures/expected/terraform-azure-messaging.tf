terraform {
  required_providers {
    azurerm = {
      source = "hashicorp/azurerm"
    }
  }
}

provider "azurerm" {
  features {}
}

variable "location" {
  type        = string
  description = "The Azure region of every resource, for example westeurope."
}

variable "resource_group_name" {
  type        = string
  description = "The resource group of every resource."
}

variable "key_vault_secret_value" {
  type        = string
  description = "The value of Key Vault secrets."
}

resource "azurerm_linux_function_app" "accept" {
  name                = "accept"
  location            = var.location
  resource_group_name = var.resource_group_name
}

resource "azurerm_servicebus_queue" "orders" {
  name = "orders"
}

resource "azurerm_key_vault_key" "key" {
  name     = "key"
  key_type = "RSA"
  key_size = 2048
  key_opts = ["decrypt", "encrypt", "unwrapKey", "wrapKey"]
}

resource "azurerm_linux_function_app" "process" {
  name                = "process"
  location            = var.location
  resource_group_name = var.resource_group_name
}

resource "azurerm_key_vault_secret" "connection" {
  name  = "connection"
  value = var.key_vault_secret_value
}

resource "azurerm_mssql_database" "db" {
  name           = "db"
  zone_redundant = true

  short_term_retention_policy {
    retention_days = 14
  }
}

resource "azurerm_redis_cache" "cache" {
  name                          = "cache"
  location                      = var.location
  resource_group_name           = var.resource_group_name
  capacity                      = 1
  family                        = "C"
  sku_name                      = "Standard"
  public_network_access_enabled = true
}

resource "azurerm_eventgrid_topic" "events" {
  name                          = "events"
  location                      = var.location
  resource_group_name           = var.resource_group_name
  public_network_access_enabled = true
}

resource "azurerm_eventgrid_event_subscription" "events_subscription_0" {
  name                 = "subscription-1"
  scope                = azurerm_eventgrid_topic.events.id
  eventhub_endpoint_id = azurerm_eventhub.audit.id
}

resource "azurerm_eventhub" "audit" {
  name              = "audit"
  partition_count   = 2
  message_retention = 1
}
