# 🤖 Botview

[![Docker Pulls](https://img.shields.io/docker/pulls/mtsrus/botview?style=flat-square)](https://hub.docker.com/r/mtsrus/botview)
[![License](https://img.shields.io/github/license/MobileTeleSystems/botview?style=flat-square)](LICENSE)
[![NestJS](https://img.shields.io/badge/NestJS-12.x-ea2845?style=flat-square&logo=nestjs)](https://nestjs.com/)
[![Playwright](https://img.shields.io/badge/Playwright-1.66-45ba4b?style=flat-square&logo=playwright)](https://playwright.dev/)

**High-performance prerendering microservice for Single Page Applications (SPA)**

Botview makes your client-side rendered web applications visible to search engine crawlers and social media bots by providing fully rendered HTML content. Built with [NestJS](https://nestjs.com/) and [Playwright](https://playwright.dev/), it delivers fast, reliable prerendering with minimal resource usage.

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 🔍 **SEO Optimization** | Makes SPA content visible to search engine crawlers (Google, Bing, Yandex, etc.) |
| 📱 **Social Media Ready** | Enables proper link previews for Facebook, Twitter, Telegram, and other platforms |
| 🚀 **Framework Agnostic** | Works with React, Vue, Angular, Svelte, jQuery, StencilJS, and any JavaScript framework |
| ⚡ **High Performance** | Lightweight Chromium engine with configurable resource blocking |
| 🔒 **Basic Auth Support** | Prerender pages behind HTTP Basic Authentication |
| 📊 **Prometheus Metrics** | Built-in monitoring with `/metrics` endpoint |
| 🎯 **Custom Status Codes** | Control HTTP response codes via meta tags |
| 🐳 **Docker Ready** | Production-ready container with multi-stage build |

---

## 📋 Table of Contents

- [Quick Start](#-quick-start)
- [Secure Docker Setup](#secure-docker-setup)
- [API Reference](#-api-reference)
- [Configuration](#-configuration)
- [Performance Optimization](#-performance-optimization)
- [Monitoring](#-monitoring)
- [Proxy Setup](#-proxy-setup)
- [Troubleshooting](#-troubleshooting)
- [Development](#-development)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🚀 Quick Start

Run Botview locally with Docker:

```bash
docker run --rm --init -p 127.0.0.1:3000:3000 -e BOTVIEW_CHROMIUM_SANDBOX=false mtsrus/botview
```

In another terminal, render a page:

```bash
curl http://127.0.0.1:3000/render/https://example.com/
```

You should see the rendered HTML. Press `Ctrl+C` to stop the container.

> This example disables the Chromium sandbox. Use it only for local tests with trusted pages. For production, follow [Secure Docker Setup](#secure-docker-setup).

---

## Secure Docker Setup

The Docker image runs as `pwuser` with the Chromium sandbox enabled by default. The host must allow unprivileged user namespaces.

### 1. Prepare seccomp.json

Use `curl` and `jq` to prepare the [Playwright seccomp profile](https://playwright.dev/docs/docker#crawling-and-scraping) for the Playwright version in the image:

```bash
curl -fsSL https://raw.githubusercontent.com/microsoft/playwright/v1.66.1/utils/docker/seccomp_profile.json |
  jq '(.syscalls[] | select(.args == null)).args = [] | .syscalls += [{"names":["clone3"],"action":"SCMP_ACT_ERRNO","errnoRet":38}]' > seccomp.json
```

### 2. Start the container

Run this command from the directory containing `seccomp.json`:

```bash
docker run --init --rm -p 127.0.0.1:3000:3000 \
  --security-opt seccomp=seccomp.json --security-opt no-new-privileges \
  --cap-drop=ALL --cap-add=SYS_CHROOT mtsrus/botview
```

### 3. Check readiness

In another terminal, verify that Chromium can start:

```bash
curl -i http://127.0.0.1:3000/health/ready
```

Expect `200 OK`. If you get `503`, check the container logs and the host's user namespace settings. Do not run the container in privileged mode. Keep Botview behind a trusted proxy and restrict outbound traffic to the sites and resources you need.

---

## 📖 API Reference

### Render Endpoint

```
GET /render/{url}
```

| Parameter | Type | Description |
|-----------|------|-------------|
| `url` | string | Absolute HTTP(S) URL, raw (proxy) or encoded as one component with `encodeURIComponent` |

**Example:**

```bash
# Render a page
curl http://localhost:3000/render/https://spa-website.com/products

# Encoded URL with query parameters
curl "http://localhost:3000/render/https%3A%2F%2Fspa-website.com%2Fsearch%3Fq%3Dtest"
```

**Response:**
- Content-Type: `text/html`
- Status: valid `prerender-status` metadata takes precedence over the final navigation response (after HTTP redirects). Otherwise Botview preserves the site's status, including `404` and `503`, and falls back to `200` only when no response is available.

Botview errors are JSON: `400` missing/malformed URL, `403` unsupported scheme, `502` failed navigation, `503` unavailable browser or shutdown, `504` timeout, `500` unexpected render failure. Disconnects cancel the render and are recorded as `499` in logs and HTTP metrics only.

### Custom Status Codes

Use a single three-digit code from `200` to `599`. Invalid values are ignored. For `301`, `302`, `303`, `307` or `308`, add `prerender-location` to set the `Location` header. Relative URLs resolve against the final page URL; only HTTP(S) destinations are used.

```html
<head>
  <!-- Return 301 redirect status -->
  <meta name="prerender-status" content="301" />
  <meta name="prerender-location" content="/new-page" />

  <!-- Alternatively, for a missing page: <meta name="prerender-status" content="404" /> -->
</head>
```

### Metrics Endpoint

```
GET /metrics
```

Returns Prometheus-formatted metrics for monitoring.

---

## ⚙️ Configuration

Configuration is validated at startup. `PORT` defaults to `3000` (1-65535). Timeouts and viewport dimensions must be positive integers. Boolean flags accept `true` or `false`. `BOTVIEW_CHROMIUM_SANDBOX` defaults to `true` in the production image and `false` for local Node.js runs.

### Timeout Settings

| Variable | Default | Description |
|----------|---------|-------------|
| `BOTVIEW_NAV_TIMEOUT` | `30000` | Maximum navigation timeout in milliseconds ([docs](https://playwright.dev/docs/api/class-page#page-set-default-navigation-timeout)) |
| `BOTVIEW_DEFAULT_TIMEOUT` | `15000` | Default timeout for page operations in milliseconds ([docs](https://playwright.dev/docs/api/class-page#page-set-default-timeout)) |
| `BOTVIEW_RENDER_TIMEOUT` | `60000` | Total render budget in milliseconds, including browser startup. Cleanup is awaited before responding. |
| `BOTVIEW_WAIT_UNTIL` | `networkidle` | Wait condition: `load`, `domcontentloaded`, `networkidle`, or `commit` ([docs](https://playwright.dev/docs/api/class-page#page-goto)) |

### Viewport Settings

| Variable | Default | Description |
|----------|---------|-------------|
| `BOTVIEW_VIEWPORT` | `360x640` | Browser viewport size in `WIDTHxHEIGHT` format |

**Example:**

```bash
docker run -d --init --security-opt seccomp=seccomp.json -p 127.0.0.1:3000:3000 \
  -e BOTVIEW_VIEWPORT="1920x1080" \
  mtsrus/botview
```

### Resource Blocking

Improve performance by blocking unnecessary resources. Set `BOTVIEW_BLOCK_URLS` to an empty string to disable the default prefixes. Encode literal commas, spaces and percent signs within individual list entries with `encodeURIComponent`.

| Variable | Default | Description |
|----------|---------|-------------|
| `BOTVIEW_BLOCK_IMAGES` | `true` | Block image loading |
| `BOTVIEW_BLOCK_STYLESHEETS` | `true` | Block CSS loading |
| `BOTVIEW_BLOCK_FONTS` | `true` | Block font loading |
| `BOTVIEW_BLOCK_MEDIA` | `true` | Block audio/video loading |
| `BOTVIEW_BLOCK_URLS` | `https://an.yandex.ru, https://mc.yandex.ru` | URL prefixes to block (comma/space separated) |
| `BOTVIEW_BLOCK_URLS_REGEX` | `` | Regex patterns to block URLs (comma/space separated) |

**Example:**

```bash
docker run -d --init --security-opt seccomp=seccomp.json -p 127.0.0.1:3000:3000 \
  -e BOTVIEW_BLOCK_URLS="https://google-analytics.com,https://facebook.com/tr" \
  -e BOTVIEW_BLOCK_URLS_REGEX=".*\.ads\..*,.*tracking.*" \
  mtsrus/botview
```

### Authentication

| Variable | Default | Description |
|----------|---------|-------------|
| `BOTVIEW_BASIC_AUTHS` | `` | HTTP Basic Auth credentials |

Encode **each field separately** using `encodeURIComponent`, then join the three fields with literal colons. Separate entries with commas or spaces. A username cannot contain a colon. The first matching normalized URL prefix wins; credentials are restricted to its origin.

```js
["https://protected.example.com:8443/", "admin", "a:b,c"].map(encodeURIComponent).join(":")
// https%3A%2F%2Fprotected.example.com%3A8443%2F:admin:a%3Ab%2Cc
```

```bash
docker run -d --init --security-opt seccomp=seccomp.json -p 127.0.0.1:3000:3000 \
  -e BOTVIEW_BASIC_AUTHS="https%3A%2F%2Fprotected.example.com%3A8443%2F:admin:a%3Ab%2Cc" \
  mtsrus/botview
```

### Logging

| Variable | Default | Description |
|----------|---------|-------------|
| `BOTVIEW_LOG_LEVEL` | `info` | Log verbosity: `trace`, `debug`, `info`, `warn`, `error`, `fatal` |

---

## 🚀 Performance Optimization

### Default Optimizations

Each render launches a fresh Chromium process and isolated context. Both are closed after the request, including on failure. No browser pool or HTML cache runs while idle. Configure caching and concurrency/rate limits at the reverse proxy. Avoid caching authenticated responses and account for variants such as `window.prerender.userAgent`.

- ✅ Images blocked (reduces bandwidth)
- ✅ Stylesheets blocked (not needed for SEO)
- ✅ Fonts blocked (reduces requests)
- ✅ Media files blocked (reduces load time)
- ✅ Yandex analytics blocked (prevents timeout issues)

### Custom Blocking Rules

Block specific URLs causing slowdowns:

```bash
# Block by URL prefix
-e BOTVIEW_BLOCK_URLS="https://slow-cdn.com,https://heavy-analytics.com"

# Block by regex pattern
-e BOTVIEW_BLOCK_URLS_REGEX=".*facebook.*widget.*,.*twitter.*embed.*"
```

### Recommended Production Settings

```bash
docker run -d --restart always --init -p 127.0.0.1:3000:3000 \
  --security-opt seccomp=seccomp.json --security-opt no-new-privileges \
  --cap-drop=ALL --cap-add=SYS_CHROOT --pids-limit=256 \
  --memory="512m" \
  --cpus="1" \
  -e BOTVIEW_NAV_TIMEOUT=20000 \
  -e BOTVIEW_DEFAULT_TIMEOUT=10000 \
  -e BOTVIEW_LOG_LEVEL=warn \
  --name botview \
  mtsrus/botview
```

---

## 📊 Monitoring

### Prometheus Metrics

Access metrics at `http://localhost:3000/metrics`:

```bash
curl http://localhost:3000/metrics
```

Alongside Node.js process, event loop and GC metrics, `/metrics` exposes:

| Metric | Meaning |
|---|---|
| `botview_render_requests_total{status}` | HTTP requests to `/render` by response status |
| `botview_render_active`, `botview_browser_contexts_active` | In-flight renders and contexts |
| `botview_render_duration_seconds` | Render duration histogram including setup and cleanup |
| `botview_render_html_bytes` | Serialized HTML size histogram |
| `botview_render_errors_total{reason}`, `botview_render_timeouts_total` | Render failures and timeouts, not upstream HTTP error responses |
| `botview_blocked_resources_total{type}` | Blocked browser requests by resource type |

Use container metrics for Chromium memory and CPU. Node.js process metrics do not include child processes.

### Health checks

- `GET /health/live` checks the HTTP process without launching Chromium.
- `GET /health/ready` returns `200` after a successful launch or `503` if unavailable. If no successful launch is known, concurrent checks share one probe which launches and immediately closes Chromium. Subsequent checks reuse the outcome until a launch fails or Chromium disconnects unexpectedly during a render.

### Prometheus Configuration

```yaml
# prometheus.yml
scrape_configs:
  - job_name: 'botview'
    static_configs:
      - targets: ['botview:3000']
    metrics_path: '/metrics'
```

### Security Note

Block the `/metrics` endpoint from external access in production:

```nginx
location /metrics {
    deny all;
    # or allow only internal IPs
    # allow 10.0.0.0/8;
    # deny all;
}
```

---

## 🔧 Proxy Setup

Configure your reverse proxy to route bot traffic to Botview.

### Nginx Configuration

```nginx
location / {
    set $prerender 0;

    # Detect search engine and social media bots
    if ($http_user_agent ~* "googlebot|bingbot|yandex|baiduspider|facebookexternalhit|twitterbot|telegrambot|linkedinbot|whatsapp|slackbot|discordbot|pinterest|applebot") {
        set $prerender 1;
    }

    # Don't prerender static files
    if ($uri ~ "\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot|pdf|zip)$") {
        set $prerender 0;
    }

    # Route to Botview for bots
    if ($prerender = 1) {
        rewrite ^ /render/$scheme://$host$request_uri? break;
        proxy_pass http://botview:3000;
    }

    # Route to application for regular users
    if ($prerender = 0) {
        proxy_pass http://app:80;
    }
}
```

### Docker Compose Example

```yaml
version: '3.8'
services:
  app:
    image: your-spa-app
    ports:
      - "80:80"

  botview:
    image: mtsrus/botview
    restart: always
    init: true
    security_opt:
      - seccomp=./seccomp.json
      - no-new-privileges:true
    cap_drop: [ALL]
    cap_add: [SYS_CHROOT]
    pids_limit: 256
    mem_limit: 512m
    cpus: 1.0
    environment:
      - BOTVIEW_LOG_LEVEL=info
    expose:
      - "3000"

  nginx:
    image: nginx:alpine
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf
    ports:
      - "443:443"
    depends_on:
      - app
      - botview
```

---

## 🔍 Troubleshooting

### Timeout Errors

**Symptom:** Requests timeout with "Leaked requests" in logs.

**Cause:** Some network requests don't complete, blocking page load.

**Solution:**

1. Check logs for leaked request URLs:
   ```bash
   docker logs botview | grep "Leaked requests"
   ```

2. Block problematic URLs:
   ```bash
    docker run -d --init --security-opt seccomp=seccomp.json -p 127.0.0.1:3000:3000 \
     -e BOTVIEW_BLOCK_URLS="https://problematic-url.com" \
     mtsrus/botview
   ```

### Memory Issues

**Solution:** Limit container memory and enable resource blocking:

```bash
docker run -d --init --security-opt seccomp=seccomp.json --memory="512m" \
  -e BOTVIEW_BLOCK_IMAGES=true \
  -e BOTVIEW_BLOCK_STYLESHEETS=true \
  mtsrus/botview
```

### Debug Mode

Enable verbose logging:

```bash
docker run -it --rm --init --security-opt seccomp=seccomp.json -p 127.0.0.1:3000:3000 \
  -e BOTVIEW_LOG_LEVEL=debug \
  mtsrus/botview
```

---

## 🛠️ Development

### Prerequisites

- Node.js 22.22.3+, 24.15.0+ or 26+ (latest LTS recommended)
- npm 10+

### Local Setup

```bash
# Clone repository
git clone https://github.com/MobileTeleSystems/botview.git
cd botview

# Install dependencies
npm ci
npx playwright install chromium --only-shell

# Run in development mode
npm run start:dev

# Run static checks and unit tests
npm run typecheck
npm run lint
npm run test:cov

# Run e2e tests
npm run test:e2e

# Build for production
npm run build
```

### Project Structure

```
src/
├── main.ts                          # Application entry point
├── app.module.ts                    # Root NestJS module
├── config.ts                        # Configuration management
├── log-levels.ts                    # Log level definitions
├── metrics.ts                       # Prometheus registry and metrics
├── controllers/
│   ├── health.controller.ts          # Liveness and readiness
│   ├── render-controller/           # Main render endpoint
│   └── metrics/                     # Prometheus metrics endpoint
├── services/
│   ├── prerender.service.ts         # Core prerendering logic
│   └── json-logger.service.ts       # Structured JSON logging
└── middleware/
    └── request-logger.middleware.ts # Request logging
```

---

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guide](CONTRIBUTING.md) for details.

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'feat: add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

## 🙏 Acknowledgments

- [NestJS](https://nestjs.com/) - Progressive Node.js framework
- [Playwright](https://playwright.dev/) - Reliable browser automation
- [@prometheus-io/client](https://github.com/prometheus/client_js) - Prometheus client for Node.js

---

Made with ❤️ by [MobileTeleSystems](https://github.com/MobileTeleSystems)
