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

variable "vm_size" {
  type        = string
  description = "The size of virtual machines, for example Standard_B2s."
}

resource "azurerm_linux_function_app" "api" {
  name                = "api"
  location            = var.location
  resource_group_name = var.resource_group_name
}

resource "azurerm_virtual_network" "vnet" {
  name                = "vnet"
  location            = var.location
  resource_group_name = var.resource_group_name
  address_space       = ["10.2.0.0/16"]
}

resource "azurerm_subnet" "firewall-subnet" {
  name                 = "firewall-subnet"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.vnet.name
  address_prefixes     = ["10.2.0.0/26"]
}

resource "azurerm_subnet" "app-subnet" {
  name                 = "app-subnet"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.vnet.name
  address_prefixes     = ["10.2.1.0/24"]
}

resource "azurerm_subnet" "aks-subnet" {
  name                 = "aks-subnet"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.vnet.name
  address_prefixes     = ["10.2.2.0/24"]
}

resource "azurerm_firewall" "firewall" {
  name                = "firewall"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku_name            = "AZFW_VNet"
  sku_tier            = "Standard"
  zones               = ["1", "2", "3"]

  ip_configuration {
    name      = "configuration"
    subnet_id = azurerm_subnet.firewall-subnet.id
  }
}

resource "azurerm_route_table" "egress" {
  name                = "egress"
  location            = var.location
  resource_group_name = var.resource_group_name

  route {
    name           = "route-1"
    address_prefix = "0.0.0.0/0"
  }
}

resource "azurerm_subnet_route_table_association" "egress_association_app-subnet" {
  subnet_id      = azurerm_subnet.app-subnet.id
  route_table_id = azurerm_route_table.egress.id
}

resource "azurerm_subnet_route_table_association" "egress_association_aks-subnet" {
  subnet_id      = azurerm_subnet.aks-subnet.id
  route_table_id = azurerm_route_table.egress.id
}

resource "azurerm_lb" "lb" {
  name                = "lb"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku                 = "Standard"
}

resource "azurerm_linux_virtual_machine_scale_set" "web" {
  name                = "web"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku                 = var.vm_size
  instances           = 2
  zones               = ["1", "2", "3"]
}

resource "azurerm_linux_virtual_machine" "batch" {
  name                = "batch"
  location            = var.location
  resource_group_name = var.resource_group_name
  size                = var.vm_size
  zone                = "1"
}

resource "azurerm_network_security_group" "app-nsg" {
  name                = "app-nsg"
  location            = var.location
  resource_group_name = var.resource_group_name

  security_rule {
    name                       = "rule-100"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "80"
    source_address_prefix      = "Internet"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "app-nsg_association_app-subnet" {
  subnet_id                 = azurerm_subnet.app-subnet.id
  network_security_group_id = azurerm_network_security_group.app-nsg.id
}

resource "azurerm_kubernetes_cluster" "cluster" {
  name                = "cluster"
  location            = var.location
  resource_group_name = var.resource_group_name
  dns_prefix          = "cluster"

  default_node_pool {
    name           = "default"
    vm_size        = var.vm_size
    node_count     = 3
    zones          = ["1", "2", "3"]
    vnet_subnet_id = azurerm_subnet.aks-subnet.id
  }

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_cosmosdb_account" "orders" {
  name                          = "orders"
  location                      = var.location
  resource_group_name           = var.resource_group_name
  offer_type                    = "Standard"
  public_network_access_enabled = true

  geo_location {
    location          = var.location
    failover_priority = 0
    zone_redundant    = true
  }
}

resource "azurerm_recovery_services_vault" "vault" {
  name                = "vault"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku                 = "Standard"
}

resource "azurerm_backup_protected_vm" "vault_vm_batch" {
  resource_group_name = var.resource_group_name
  recovery_vault_name = azurerm_recovery_services_vault.vault.name
  source_vm_id        = azurerm_linux_virtual_machine.batch.id
}
