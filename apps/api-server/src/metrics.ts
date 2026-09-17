export type Metrics = {
  startedAt: number;
  activeRequests: number;
  requestsTotal: Map<string, number>;
  responsesTotal: Map<string, number>;
  eventsTotal: Map<string, number>;
};

export function createMetrics(now = Date.now()): Metrics {
  return {
    startedAt: now,
    activeRequests: 0,
    requestsTotal: new Map(),
    responsesTotal: new Map(),
    eventsTotal: new Map(),
  };
}

function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function metricLabel(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll('"', '\\"');
}

export function recordRequest(metrics: Metrics, method: string): void {
  metrics.activeRequests += 1;
  increment(metrics.requestsTotal, method.toUpperCase());
}

export function recordResponse(metrics: Metrics, method: string, route: string, statusCode: number): void {
  metrics.activeRequests = Math.max(0, metrics.activeRequests - 1);
  increment(metrics.responsesTotal, `${method.toUpperCase()}\u0000${route}\u0000${statusCode}`);
}

export function recordEvent(metrics: Metrics, event: string): void {
  increment(metrics.eventsTotal, event);
}

export function renderPrometheus(metrics: Metrics, now = Date.now()): string {
  const lines = [
    "# HELP lumatl_process_uptime_seconds API process uptime in seconds.",
    "# TYPE lumatl_process_uptime_seconds gauge",
    `lumatl_process_uptime_seconds ${Math.max(0, now - metrics.startedAt) / 1000}`,
    "# HELP lumatl_http_active_requests Current number of requests being processed.",
    "# TYPE lumatl_http_active_requests gauge",
    `lumatl_http_active_requests ${metrics.activeRequests}`,
    "# HELP lumatl_http_requests_total HTTP requests received.",
    "# TYPE lumatl_http_requests_total counter",
  ];
  for (const [method, count] of metrics.requestsTotal) {
    lines.push(`lumatl_http_requests_total{method="${metricLabel(method)}"} ${count}`);
  }
  lines.push(
    "# HELP lumatl_http_responses_total HTTP responses by route and status.",
    "# TYPE lumatl_http_responses_total counter",
  );
  for (const [key, count] of metrics.responsesTotal) {
    const [method, route, status] = key.split("\u0000");
    lines.push(`lumatl_http_responses_total{method="${metricLabel(method)}",route="${metricLabel(route)}",status="${metricLabel(status)}"} ${count}`);
  }
  lines.push(
    "# HELP lumatl_events_total LumaTL domain lifecycle events.",
    "# TYPE lumatl_events_total counter",
  );
  for (const [event, count] of metrics.eventsTotal) {
    lines.push(`lumatl_events_total{event="${metricLabel(event)}"} ${count}`);
  }
  return `${lines.join("\n")}\n`;
}
