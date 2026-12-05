# ───────────────────────────── Cloudflare: CDN, WAF, DDoS, edge rate limits ─────────────────────────────
resource "cloudflare_record" "apex" {
  zone_id = var.cloudflare_zone_id
  name    = "@"
  type    = "CNAME"
  content = aws_lb.main.dns_name
  proxied = true
}

resource "cloudflare_record" "www" {
  zone_id = var.cloudflare_zone_id
  name    = "www"
  type    = "CNAME"
  content = var.domain
  proxied = true
}

resource "cloudflare_zone_settings_override" "main" {
  zone_id = var.cloudflare_zone_id
  settings {
    ssl                      = "strict"
    min_tls_version          = "1.2"
    tls_1_3                  = "zrt"
    always_use_https         = "on"
    automatic_https_rewrites = "on"
    brotli                   = "on"
    http3                    = "on"
    early_hints              = "on"
    security_level           = "medium"
    browser_check            = "on"
    opportunistic_encryption = "on"
    security_header {
      enabled            = true
      max_age            = 63072000
      include_subdomains = true
      preload            = true
      nosniff            = true
    }
  }
}

# Only Cloudflare can talk to the origin (mTLS) — see infra/nginx/production.conf.
resource "cloudflare_authenticated_origin_pulls" "main" {
  zone_id = var.cloudflare_zone_id
  enabled = true
}

# Managed WAF rulesets (Cloudflare Managed + OWASP Core).
resource "cloudflare_ruleset" "waf_managed" {
  zone_id = var.cloudflare_zone_id
  name    = "aesthetiq managed WAF"
  kind    = "zone"
  phase   = "http_request_firewall_managed"

  rules {
    action      = "execute"
    expression  = "true"
    description = "Cloudflare Managed Ruleset"
    action_parameters { id = "efb7b8c949ac4650a09736fc376e9aee" }
  }
  rules {
    action      = "execute"
    expression  = "true"
    description = "OWASP Core Ruleset"
    action_parameters { id = "4814384a9e5d4991b9815dcfc25d2f1f" }
  }
}

# Custom firewall rules.
resource "cloudflare_ruleset" "waf_custom" {
  zone_id = var.cloudflare_zone_id
  name    = "aesthetiq custom rules"
  kind    = "zone"
  phase   = "http_request_firewall_custom"

  rules {
    action      = "block"
    description = "Block probes for secrets and admin panels of other stacks"
    expression  = "(http.request.uri.path contains \"/.env\") or (http.request.uri.path contains \"/.git\") or (http.request.uri.path contains \"wp-login\") or (http.request.uri.path contains \"phpmyadmin\")"
  }
  rules {
    action      = "managed_challenge"
    description = "Challenge non-browser traffic to the staff workspace"
    expression  = "(starts_with(http.request.uri.path, \"/admin\")) and (cf.client.bot or cf.threat_score gt 10)"
  }
  rules {
    action      = "block"
    description = "Webhooks only from provider networks are verified by HMAC; block obvious abuse"
    expression  = "(starts_with(http.request.uri.path, \"/api/v1/webhooks\")) and (http.request.method ne \"POST\" and http.request.method ne \"GET\")"
  }
}

# Edge rate limiting (DDoS protection is always on for proxied records).
resource "cloudflare_ruleset" "rate_limit" {
  zone_id = var.cloudflare_zone_id
  name    = "aesthetiq rate limits"
  kind    = "zone"
  phase   = "http_ratelimit"

  rules {
    action      = "block"
    description = "Login / MFA brute force"
    expression  = "(starts_with(http.request.uri.path, \"/api/v1/auth/\"))"
    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 60
      requests_per_period = 20
      mitigation_timeout  = 600
    }
  }
  rules {
    action      = "managed_challenge"
    description = "Booking & AI concierge abuse"
    expression  = "(http.request.uri.path eq \"/api/v1/appointments\") or (starts_with(http.request.uri.path, \"/api/v1/ai/\"))"
    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 60
      requests_per_period = 40
      mitigation_timeout  = 300
    }
  }
  rules {
    action      = "block"
    description = "Document download / upload scraping"
    expression  = "(starts_with(http.request.uri.path, \"/api/v1/files\"))"
    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 60
      requests_per_period = 90
      mitigation_timeout  = 600
    }
  }
  rules {
    action      = "managed_challenge"
    description = "Patient search / lookup enumeration"
    expression  = "(starts_with(http.request.uri.path, \"/api/v1/patients/search\")) or (starts_with(http.request.uri.path, \"/api/v1/patients/lookup\")) or (starts_with(http.request.uri.path, \"/api/v1/patients/identify\")) or (starts_with(http.request.uri.path, \"/api/v1/search\"))"
    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = 60
      requests_per_period = 90
      mitigation_timeout  = 300
    }
  }
}

# Cache: static marketing assets at the edge; never cache API or authenticated pages.
resource "cloudflare_ruleset" "cache" {
  zone_id = var.cloudflare_zone_id
  name    = "aesthetiq cache rules"
  kind    = "zone"
  phase   = "http_request_cache_settings"

  rules {
    action      = "set_cache_settings"
    description = "Bypass cache for API, portal and admin"
    expression  = "(starts_with(http.request.uri.path, \"/api/\")) or (starts_with(http.request.uri.path, \"/portal\")) or (starts_with(http.request.uri.path, \"/admin\"))"
    action_parameters { cache = false }
  }
  rules {
    action      = "set_cache_settings"
    description = "Immutable Next.js assets"
    expression  = "(starts_with(http.request.uri.path, \"/_next/static/\"))"
    action_parameters {
      cache = true
      edge_ttl {
        mode    = "override_origin"
        default = 31536000
      }
      browser_ttl { mode = "respect_origin" }
    }
  }
}
