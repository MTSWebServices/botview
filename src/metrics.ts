import {
    collectDefaultMetrics,
    Counter,
    Gauge,
    Histogram,
    Registry,
} from "@prometheus-io/client";

export const register = new Registry();
collectDefaultMetrics({ register, eventLoopMonitoringPrecision: 100 });
const registers = [register];

export const metrics = {
    requests: new Counter({
        registers,
        name: "botview_render_requests_total",
        help: "Completed render HTTP requests by status, including client disconnects (499).",
        labelNames: ["status"],
    }),
    active: new Gauge({
        registers,
        name: "botview_render_active",
        help: "In-flight renders including setup and cleanup.",
    }),
    contexts: new Gauge({
        registers,
        name: "botview_browser_contexts_active",
        help: "Browser contexts in use by renders.",
    }),
    duration: new Histogram({
        registers,
        name: "botview_render_duration_seconds",
        help: "Time spent rendering including browser startup and cleanup.",
        buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60],
    }),
    errors: new Counter({
        registers,
        name: "botview_render_errors_total",
        help: "Render failures by reason, excluding HTTP responses from the site.",
        labelNames: ["reason"],
    }),
    timeouts: new Counter({
        registers,
        name: "botview_render_timeouts_total",
        help: "Renders that exceeded a time limit.",
    }),
    html: new Histogram({
        registers,
        name: "botview_render_html_bytes",
        help: "Size of serialized HTML in bytes.",
        buckets: [1024, 16384, 65536, 262144, 1048576, 4194304],
    }),
    blocked: new Counter({
        registers,
        name: "botview_blocked_resources_total",
        help: "Blocked browser requests by resource type.",
        labelNames: ["type"],
    }),
};
