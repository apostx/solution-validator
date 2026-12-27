terraform {
  required_providers {
    google = {
      source = "hashicorp/google"
    }
  }
}

provider "google" {}

variable "machine_type" {
  type        = string
  description = "The machine type of Compute Engine instances, for example e2-small."
}

variable "sql_tier" {
  type        = string
  description = "The machine tier of Cloud SQL instances, for example db-custom-1-3840."
}

resource "google_compute_network" "vpc" {
  name                    = "vpc"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "app-subnet" {
  name                     = "app-subnet"
  ip_cidr_range            = "10.10.1.0/24"
  region                   = "europe-west1"
  network                  = google_compute_network.vpc.id
  private_ip_google_access = true
}

resource "google_compute_subnetwork" "ops-subnet" {
  name                     = "ops-subnet"
  ip_cidr_range            = "10.10.2.0/24"
  region                   = "europe-west1"
  network                  = google_compute_network.vpc.id
  private_ip_google_access = false
}

resource "google_compute_backend_service" "lb" {
  name                  = "lb"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTP"
}

resource "google_compute_url_map" "lb_url_map" {
  name            = "lb"
  default_service = google_compute_backend_service.lb.id
}

resource "google_compute_instance" "web-b" {
  name         = "web-b"
  zone         = "europe-west1-b"
  machine_type = var.machine_type

  network_interface {
    subnetwork = google_compute_subnetwork.app-subnet.id
  }
}

resource "google_compute_instance" "web-c" {
  name         = "web-c"
  zone         = "europe-west1-c"
  machine_type = var.machine_type

  network_interface {
    subnetwork = google_compute_subnetwork.app-subnet.id
  }
}

resource "google_sql_database_instance" "db" {
  name                = "db"
  region              = "europe-west1"
  database_version    = "POSTGRES_16"
  deletion_protection = true

  settings {
    tier              = var.sql_tier
    availability_type = "REGIONAL"

    backup_configuration {
      point_in_time_recovery_enabled = true
    }

    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.vpc.id
      ssl_mode        = "ENCRYPTED_ONLY"
    }
  }
}

resource "google_storage_bucket" "assets" {
  name                        = "assets"
  location                    = "europe-west1"
  uniform_bucket_level_access = true
}

resource "google_compute_instance" "jump" {
  name         = "jump"
  zone         = "europe-west1-b"
  machine_type = var.machine_type

  network_interface {
    subnetwork = google_compute_subnetwork.ops-subnet.id

    access_config {}
  }
}

resource "google_compute_instance" "batch" {
  name         = "batch"
  zone         = "europe-west1-b"
  machine_type = var.machine_type

  network_interface {
    subnetwork = google_compute_subnetwork.ops-subnet.id
  }
}

resource "google_compute_router" "nat" {
  name    = "nat"
  region  = "europe-west1"
  network = google_compute_network.vpc.id
}

resource "google_compute_router_nat" "nat_nat" {
  name                               = "nat"
  router                             = google_compute_router.nat.name
  region                             = "europe-west1"
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"

  subnetwork {
    name                    = google_compute_subnetwork.ops-subnet.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }
}

resource "google_compute_firewall" "allow-lb" {
  name     = "allow-lb"
  network  = google_compute_network.vpc.id
  priority = 1000
}

resource "google_compute_firewall" "deny-internal" {
  name     = "deny-internal"
  network  = google_compute_network.vpc.id
  priority = 2000
}

resource "google_compute_firewall" "allow-ssh" {
  name     = "allow-ssh"
  network  = google_compute_network.vpc.id
  priority = 1000
}
