import { describe, expect, it } from "vitest";
import { createMetrics, recordEvent, recordRequest, recordResponse, renderPrometheus } from "../apps/api-server/src/metrics";

describe("API metrics", () => {
  it("renders escaped labels, request activity, responses, and domain events", () => {
    const metrics = createMetrics(1_000);
    recordRequest(metrics, "post");
    recordEvent(metrics, "launch_session_created");
    recordResponse(metrics, "post", "/launch-sessions/:id", 201);

    const rendered = renderPrometheus(metrics, 3_500);

    expect(rendered).toContain("lumatl_process_uptime_seconds 2.5");
    expect(rendered).toContain("lumatl_http_active_requests 0");
    expect(rendered).toContain('lumatl_http_requests_total{method="POST"} 1');
    expect(rendered).toContain('lumatl_http_responses_total{method="POST",route="/launch-sessions/:id",status="201"} 1');
    expect(rendered).toContain('lumatl_events_total{event="launch_session_created"} 1');
  });

  it("never lets active request count become negative", () => {
    const metrics = createMetrics();
    recordResponse(metrics, "GET", "/health", 200);
    expect(renderPrometheus(metrics)).toContain("lumatl_http_active_requests 0");
  });
});
