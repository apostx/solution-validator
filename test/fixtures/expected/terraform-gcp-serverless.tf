terraform {
  required_providers {
    google = {
      source = "hashicorp/google"
    }
  }
}

provider "google" {}

variable "container_image" {
  type        = string
  description = "The container image of Cloud Run services."
}

resource "google_cloud_run_v2_service" "api" {
  name     = "api"
  location = "europe-west1"

  template {
    containers {
      image = var.container_image
    }
  }
}

resource "google_cloud_run_v2_service_iam_member" "api_public" {
  name     = google_cloud_run_v2_service.api.name
  location = google_cloud_run_v2_service.api.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_firestore_database" "orders" {
  name                              = "orders"
  location_id                       = "eur3"
  type                              = "FIRESTORE_NATIVE"
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  delete_protection_state           = "DELETE_PROTECTION_ENABLED"
}

resource "google_pubsub_topic" "order-events" {
  name = "order-events"
}

resource "google_pubsub_subscription" "receipts-sub" {
  name = "receipts-sub"
}

resource "google_pubsub_subscription" "audit-sub" {
  name = "audit-sub"
}

resource "google_cloudfunctions2_function" "receipts" {
  name     = "receipts"
  location = "europe-west1"
}

resource "google_cloud_run_v2_service" "auditor" {
  name     = "auditor"
  location = "europe-west1"

  template {
    containers {
      image = var.container_image
    }
  }
}

resource "google_storage_bucket" "documents" {
  name                        = "documents"
  location                    = "europe-west1"
  uniform_bucket_level_access = true

  versioning {
    enabled = true
  }
}
