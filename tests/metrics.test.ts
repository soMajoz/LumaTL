import { describe, expect, it } from "vitest";
import { createMetrics, metricsCredentialFromHeaders, recordEvent, recordJobFailure, recordJobSuccess, recordRequest, recordResponse, renderPrometheus } from "../apps/api-server/src/metrics";

describe("API metrics", () => {
  it("renders escaped labels, request activity, responses, and domain events", () => {
    const metrics = createMetrics(1_000);
    recordRequest(metrics, "post");
    recordEvent(metrics, "launch_session_created");
    recordJobSuccess(metrics, "housekeeping", 2_000);
    recordJobFailure(metrics, "notification_outbox", 2_500);
    recordResponse(metrics, "post", "/launch-sessions/:id", 201);

    const rendered = renderPrometheus(metrics, 3_500);

    expect(rendered).toContain("lumatl_process_uptime_seconds 2.5");
    expect(rendered).toContain("lumatl_http_active_requests 0");
    expect(rendered).toContain('lumatl_http_requests_total{method="POST"} 1');
    expect(rendered).toContain('lumatl_http_responses_total{method="POST",route="/launch-sessions/:id",status="201"} 1');
    expect(rendered).toContain('lumatl_events_total{event="launch_session_created"} 1');
    expect(rendered).toContain('lumatl_job_runs_total{job="housekeeping",status="success"} 1');
    expect(rendered).toContain('lumatl_job_runs_total{job="notification_outbox",status="failure"} 1');
    expect(rendered).toContain('lumatl_job_last_success_timestamp_seconds{job="housekeeping"} 2');
    expect(rendered).toContain('lumatl_job_last_failure_timestamp_seconds{job="notification_outbox"} 2.5');
  });

  it("never lets active request count become negative", () => {
    const metrics = createMetrics();
    recordResponse(metrics, "GET", "/health", 200);
    expect(renderPrometheus(metrics)).toContain("lumatl_http_active_requests 0");
  });

  it("records missing artifact storage operations as failures", () => {
    const metrics = createMetrics();
    recordJobFailure(metrics, "artifact_storage", 4_000);
    expect(renderPrometheus(metrics)).toContain('lumatl_job_runs_total{job="artifact_storage",status="failure"} 1');
  });

  it("escapes carriage returns in Prometheus labels", () => {
    const metrics = createMetrics();
    recordResponse(metrics, "GET", "/health\r\n", 200);
    expect(renderPrometheus(metrics)).toContain('route="/health\\r\\n"');
  });

  it("extracts both supported scrape credential formats", () => {
    expect(metricsCredentialFromHeaders({ "x-lumatl-metrics-token": "header-secret" })).toBe("header-secret");
    expect(metricsCredentialFromHeaders({ authorization: "Bearer bearer-secret" })).toBe("bearer-secret");
    expect(metricsCredentialFromHeaders({ authorization: "Basic not-supported" })).toBeUndefined();
    expect(metricsCredentialFromHeaders({ "x-lumatl-metrics-token": ["ambiguous"] })).toBeUndefined();
  });
});
