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

variable "resource_group_name" {
  type        = string
  description = "The resource group of every resource."
}

variable "front_door_sku_name" {
  type        = string
  description = "The Front Door tier, Standard_AzureFrontDoor or Premium_AzureFrontDoor."
}

variable "dns_zone_name" {
  type        = string
  description = "The Azure DNS zone of every DNS record, for example example.com."
}

resource "azurerm_dns_cname_record" "dns-api" {
  name                = "api"
  zone_name           = var.dns_zone_name
  resource_group_name = var.resource_group_name
}

resource "azurerm_traffic_manager_profile" "tm" {
  name                   = "tm"
  resource_group_name    = var.resource_group_name
  traffic_routing_method = "Priority"
}

resource "azurerm_api_management" "apim-we" {
  name                = "apim-we"
  location            = "westeurope"
  resource_group_name = var.resource_group_name
}

resource "azurerm_api_management" "apim-ne" {
  name                = "apim-ne"
  location            = "northeurope"
  resource_group_name = var.resource_group_name
}

resource "azurerm_linux_function_app" "orders-we" {
  name                = "orders-we"
  location            = "westeurope"
  resource_group_name = var.resource_group_name
}

resource "azurerm_linux_function_app" "orders-ne" {
  name                = "orders-ne"
  location            = "northeurope"
  resource_group_name = var.resource_group_name
}

resource "azurerm_cdn_frontdoor_profile" "fd" {
  name                = "fd"
  resource_group_name = var.resource_group_name
  sku_name            = var.front_door_sku_name
}

resource "azurerm_cdn_frontdoor_endpoint" "fd_endpoint" {
  name                     = "fd"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.fd.id
}

resource "azurerm_linux_function_app" "web-we" {
  name                = "web-we"
  location            = "westeurope"
  resource_group_name = var.resource_group_name
}

resource "azurerm_storage_container" "site" {
  name                  = "site"
  container_access_type = "blob"
}
