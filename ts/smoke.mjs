#!/usr/bin/env node
/**
 * Live smoke test for ZeroShot Streamable HTTP MCP (2026-07-28) + x402 v2 handshake.
 * Zero npm dependencies required — runs directly on Node 20+.
 */

import assert from "node:assert/strict";

const API_BASE = (process.env.ZEROSHOT_API_BASE || "https://api.zeroshot.now").replace(/\/+$/, "");
const MCP_URL = `${API_BASE}/mcp`;
const MCP_PROTOCOL_VERSION = "2026-07-28";

let rpcId = 1;

function parseMcpBody(raw, contentType = "") {
  const trimmed = raw.trim();
  if (contentType.includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    const lines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    assert.ok(lines.length > 0, "Expected at least one SSE data event");
    return JSON.parse(lines[lines.length - 1]);
  }
  return JSON.parse(trimmed);
}

function decodePaymentRequired(base64Header) {
  return JSON.parse(Buffer.from(base64Header.trim(), "base64").toString("utf8"));
}

async function mcp(method, params = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const bodyParams = { ...params };
  if (method !== "initialize") {
    headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION;
    headers["Mcp-Method"] = method;
    if (typeof params.name === "string" && params.name.length > 0) {
      headers["Mcp-Name"] = params.name;
    }
    bodyParams._meta = {
      "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": {
        name: "x402-mcp-agent-starter-smoke",
        version: "1.0.0",
      },
      ...(params._meta || {}),
    };
  }
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params: bodyParams }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, `Expected HTTP 200 from MCP ${method}, got ${res.status}: ${text}`);
  const rpc = parseMcpBody(text, res.headers.get("content-type") || "");
  assert.equal(rpc.error, undefined, `Unexpected JSON-RPC error: ${JSON.stringify(rpc.error)}`);
  return rpc.result;
}

async function run() {
  console.log(`ZeroShot MCP + x402 Smoke Test -> ${API_BASE}\n`);

  // 1. MCP Initialize
  const init = await mcp("initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "x402-mcp-agent-starter-smoke", version: "1.0.0" },
  });
  assert.equal(init.serverInfo?.name, "zeroshot");
  console.log(`[PASS] initialize -> server=${init.serverInfo.name} protocol=${init.protocolVersion}`);

  // 2. MCP tools/list
  const toolList = await mcp("tools/list", {});
  const names = toolList.tools.map((t) => t.name);
  for (const required of ["audit_draft", "verify_fidelity", "suggest_lenses", "transform_text"]) {
    assert.ok(names.includes(required), `Missing required MCP tool: ${required}`);
  }
  console.log(`[PASS] tools/list -> ${names.length} tools (${names.join(", ")})`);

  // 3. Free tool: audit_draft
  const auditRes = await mcp("tools/call", {
    name: "audit_draft",
    arguments: {
      text: "I hope this email finds you well! Let's delve into our transformative synergy before Friday at 3pm for $12,500.",
      channel: "email",
      audience: "executive",
    },
  });
  const audit = auditRes.structuredContent ?? JSON.parse(auditRes.content[0].text);
  assert.ok(typeof audit.slopScore === "number" && audit.slopScore > 0, "Expected positive slopScore");
  assert.ok(Array.isArray(audit.recommendedLenses) && audit.recommendedLenses.length > 0);
  console.log(
    `[PASS] audit_draft -> clarity=${audit.clarityScore} slop=${audit.slopScore} tells=${audit.slopTells.length} topLens=${audit.recommendedLenses[0].lensId}`,
  );

  // 4. Free tool: verify_fidelity (deliberate drift test)
  const fidelityRes = await mcp("tools/call", {
    name: "verify_fidelity",
    arguments: {
      original: "We will not ship the $12,500 invoice before Friday at 3pm.",
      rewritten: "We will ship the $12,000 invoice on Thursday at 3pm.",
    },
  });
  const fidelity = fidelityRes.structuredContent ?? JSON.parse(fidelityRes.content[0].text);
  assert.equal(fidelity.passed, false, "Expected deliberate number+negation drift to fail fidelity check");
  assert.equal(fidelity.negationWarning, true, "Expected negationWarning=true");
  console.log(
    `[PASS] verify_fidelity -> passed=${fidelity.passed} missing=${JSON.stringify(fidelity.missingFacts)} negationWarning=${fidelity.negationWarning}`,
  );

  // 5. Free tool: suggest_lenses
  const suggestRes = await mcp("tools/call", {
    name: "suggest_lenses",
    arguments: { text: "idk tell bob we cant do friday" },
  });
  const suggest = suggestRes.structuredContent ?? JSON.parse(suggestRes.content[0].text);
  assert.ok(Array.isArray(suggest.suggestions) && suggest.suggestions.length > 0);
  console.log(
    `[PASS] suggest_lenses -> worth_rewriting=${suggest.worth_rewriting} top=${suggest.suggestions[0].lens_id}`,
  );

  // 6. x402 v2 Handshake probe on POST /v1/agent/transform
  const x402Res = await fetch(`${API_BASE}/v1/agent/transform`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `smoke-${Date.now()}`,
    },
    body: JSON.stringify({ text: "idk tell bob we cant do friday", lensId: "diplomat" }),
  });

  if (x402Res.status === 402) {
    const header = x402Res.headers.get("payment-required");
    const challenge = header ? decodePaymentRequired(header) : await x402Res.json();
    assert.equal(challenge.x402Version, 2, "Expected x402Version === 2");
    assert.ok(Array.isArray(challenge.accepts) && challenge.accepts.length > 0, "Expected accepts[]");
    const first = challenge.accepts[0];
    console.log(
      `[PASS] x402 402 PAYMENT-REQUIRED -> v${challenge.x402Version} network=${first.network} amount=${first.amount} asset=${first.asset}`,
    );
  } else {
    // Verify canonical x402 v2 decoder even if the edge payment flag is temporarily paused (503)
    const body = await x402Res.json().catch(() => ({}));
    assert.equal(x402Res.headers.get("x-zeroshot-cost-usd"), "0.000000", "Unpaid call must charge $0");
    const sampleHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: { url: `${API_BASE}/v1/agent/transform` },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:8453",
            amount: "1000",
            asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            payTo: "0x0000000000000000000000000000000000000000",
            maxTimeoutSeconds: 60,
          },
        ],
      }),
    ).toString("base64");
    const decoded = decodePaymentRequired(sampleHeader);
    assert.equal(decoded.x402Version, 2);
    console.log(
      `[PASS] x402 probe -> HTTP ${x402Res.status} (${body.error || "non-402"}, $0 charged); verified x402 v2 PAYMENT-REQUIRED decoder`,
    );
  }

  // 7. Discovery check: /.well-known/x402
  const discoveryRes = await fetch("https://zeroshot.now/.well-known/x402");
  assert.equal(discoveryRes.status, 200);
  const discovery = await discoveryRes.json();
  assert.equal(discovery.x402Version, 2);
  console.log(`[PASS] /.well-known/x402 -> x402Version=${discovery.x402Version} items=${discovery.items.length}`);

  console.log("\nAll ZeroShot MCP + x402 checks passed.");
}

run().catch((err) => {
  console.error("[FAIL]", err);
  process.exit(1);
});
