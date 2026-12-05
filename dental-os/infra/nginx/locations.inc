# Shared location blocks (included by local.conf and production.conf)
add_header X-Request-Id $request_id always;
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options DENY always;
add_header Referrer-Policy strict-origin-when-cross-origin always;

# Block scanners probing for common exploits.
location ~* (\.env|\.git|wp-admin|wp-login|phpmyadmin|\.php$) { return 404; }

location /api/v1/auth/ {
  limit_req zone=auth burst=5 nodelay;
  proxy_pass http://api;
  include /etc/nginx/conf.d/proxy_params.inc;
}
location = /api/v1/appointments {
  limit_req zone=booking burst=10 nodelay;
  proxy_pass http://api;
  include /etc/nginx/conf.d/proxy_params.inc;
}
location /api/v1/ai/ {
  limit_req zone=ai burst=10 nodelay;
  proxy_pass http://api;
  include /etc/nginx/conf.d/proxy_params.inc;
}
# Server-sent events: no buffering, long read timeout.
location /api/v1/admin/events {
  proxy_pass http://api;
  proxy_buffering off;
  proxy_cache off;
  proxy_read_timeout 1h;
  include /etc/nginx/conf.d/proxy_params.inc;
}
location /api/ {
  limit_req zone=general burst=40 nodelay;
  proxy_pass http://api;
  include /etc/nginx/conf.d/proxy_params.inc;
}
# Immutable hashed assets → long-lived cache at Cloudflare and the browser.
location /_next/static/ {
  proxy_pass http://web;
  add_header Cache-Control "public, max-age=31536000, immutable";
}
location / {
  limit_req zone=general burst=60 nodelay;
  proxy_pass http://web;
  include /etc/nginx/conf.d/proxy_params.inc;
}
