environment        = "prod"
region             = "ap-south-1"
dr_region          = "ap-south-2"
domain             = "aesthetiq.example"
cloudflare_zone_id = "REPLACE"
image_tag          = "set-by-ci"
alert_email        = "it@aesthetiq.example"
# cloudflare_api_token comes from TF_VAR_cloudflare_api_token in CI — never commit it.
