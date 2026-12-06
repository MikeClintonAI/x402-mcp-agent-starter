<!-- zeroshot-brand-header:start -->
<div align="center">
  <a href="https://zeroshot.now">
    <img src="https://zeroshot.now/logo-512.png" alt="Zero Shot" width="88" height="88" />
  </a>
  <h1>x402 + MCP Streamable HTTP Agent Starter</h1>
  <p>
    <a href="https://zeroshot.now"><img src="https://api.zeroshot.now/badge/lenses.svg" alt="Zero Shot 996 Lenses" /></a>
    <a href="https://zeroshot.now/demo"><img src="https://img.shields.io/badge/Try_Live_Demo-zeroshot.now-00e5ff?style=flat&labelColor=0b0f17" alt="Try Live Demo" /></a>
    <a href="https://api.zeroshot.now/mcp"><img src="https://img.shields.io/badge/MCP-Streamable_HTTP-ff2bd6?style=flat&labelColor=0b0f17" alt="Zero Shot MCP" /></a>
  </p>
  <p>
    <a href="https://zeroshot.now"><strong>zeroshot.now</strong></a> ·
    <a href="https://zeroshot.now/demo">Live Demo</a> ·
    <a href="https://zeroshot.now/lenses">996 Lenses</a> ·
    <a href="https://zeroshot.now/setup">Setup</a> ·
    <a href="https://zeroshot.now/agents">MCP &amp; Agents</a>
  </p>
  <p>
    <a href="https://zeroshot.now">
      <img src="https://zeroshot.now/og-zeroshot.png" alt="Zero Shot — Transform text anywhere with one hotkey (Alt+Shift+Z)" width="760" />
    </a>
  </p>
</div>
<!-- zeroshot-brand-header:end -->

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%202026--07--28-00d4aa)](https://api.zeroshot.now/mcp)
[![x402](https://img.shields.io/badge/x402-v2%20USDC-6366f1)](https://zeroshot.now/.well-known/x402)

A **zero-dependency** reference starter kit for building AI agents that speak **MCP Streamable HTTP (`2026-07-28`)** and **x402 v2 USDC micropayments** in both **TypeScript** and **Python**, pre-wired against [ZeroShot's live Edge API](https://zeroshot.now):

- **Remote MCP Endpoint:** `https://api.zeroshot.now/mcp`
- **x402 v2 Transform Endpoint:** `https://api.zeroshot.now/v1/agent/transform`
- **Try-Before-You-Buy Sandbox:** `https://api.zeroshot.now/v1/agent/try`
- **OpenAPI Spec:** `https://zeroshot.now/openapi.json`
- **x402 Discovery:** `https://zeroshot.now/.well-known/x402`

No `npm install` or `pip install` required to run the starter or live smoke tests.

## Quickstart (30 seconds)

```bash
git clone https://github.com/MikeClintonAI/x402-mcp-agent-starter.git
cd x402-mcp-agent-starter

# Run the live Node / TypeScript smoke test (Node 20+)
node ts/smoke.mjs

# Run the live Python smoke test (Python 3.10+)
python3 python/smoke.py
```

Want the local `zs` CLI too? Install directly without npm:

```bash
curl -fsSL https://zeroshot.now/install.sh | ZEROSHOT_CLI_ONLY=1 sh
```

## What's Inside

| File | Description |
| --- | --- |
| [`ts/client.ts`](ts/client.ts) | Typed zero-dependency TypeScript client for MCP Streamable HTTP (JSON + SSE) and x402 v2 (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `Idempotency-Key`) |
| [`ts/smoke.mjs`](ts/smoke.mjs) | Live end-to-end smoke test verifying `initialize`, `tools/list`, `audit_draft`, `verify_fidelity`, `suggest_lenses`, `/.well-known/x402`, and the `402` handshake |
| [`python/client.py`](python/client.py) | Stdlib-only Python 3.10+ MCP Streamable HTTP + x402 v2 client |
| [`python/smoke.py`](python/smoke.py) | Live Python smoke test against `https://api.zeroshot.now/mcp` |

## Free Zero-Auth MCP Tools vs. Paid x402 Transforms

| Tool / Endpoint | Auth / Payment | What It Does |
| --- | --- | --- |
| `audit_draft` (MCP) | **Free (no auth)** | Detects AI-slop tells, passive-aggressive/blunt tone risks, clarity score (0–100), and recommends lenses |
| `verify_fidelity` (MCP) | **Free (no auth)** | Deterministic zero-LLM fact-preservation diff catching dropped numbers, dates, currencies, URLs, and negation flips |
| `suggest_lenses` (MCP) | **Free (no auth)** | Picks the highest-fit ZeroShot lenses for a given draft |
| `search_lenses` / `list_lenses` (MCP) | **Free (no auth)** | Semantic vector search & browsing across all 996 public lenses |
| `POST /v1/agent/try` | **Free sandbox** | Rate-limited try-before-you-buy rewrite sandbox for short drafts |
| `POST /v1/agent/transform` | **x402 v2 USDC** or Bearer credits | Pay-per-call rewrite with automatic fidelity verification (**$0 charged** if fidelity fails or model errors) |

## x402 v2 Payment Handshake Flow

```text
Agent                                    https://api.zeroshot.now
  │                                                 │
  ├── POST /v1/agent/transform ────────────────────▶│  (with Idempotency-Key)
  │◀── HTTP 402 Payment Required ───────────────────┤  PAYMENT-REQUIRED: base64(PaymentRequired v2)
  │                                                 │
  │  [Decode accepts[] & sign USDC authorization]   │
  │                                                 │
  ├── POST /v1/agent/transform ────────────────────▶│  PAYMENT-SIGNATURE: base64(PaymentPayload)
  │◀── HTTP 200 OK ─────────────────────────────────┤  PAYMENT-RESPONSE + X-ZeroShot-Fidelity-Passed: true
```

## TypeScript Usage

```ts
import { ZeroShotAgentClient } from "./ts/client.ts";

const client = new ZeroShotAgentClient();
await client.initialize();

// 1. Free pre-flight AI-slop & tone risk audit
const audit = await client.auditDraft(
  "I hope this email finds you well! Let's delve into synergy on Friday for $12,500.",
  { channel: "email", audience: "executive" },
);

// 2. Free deterministic fact-preservation verification
const fidelity = await client.verifyFidelity(
  "We will not ship the $12,500 invoice before Friday at 3pm.",
  "We will ship the $12,000 invoice on Thursday at 3pm.",
);

// 3. Paid x402 v2 transform (pass your wallet signer callback)
const challengeOrResult = await client.transformWithX402(
  "idk tell bob we cant do friday",
  "diplomat",
  {
    signer: async (paymentRequired) => {
      // Sign paymentRequired.accepts[0] using your x402 wallet / Coinbase CDP SDK
      return signX402Payload(paymentRequired);
    },
  },
);
```

## Python Usage

```python
from python.client import ZeroShotAgentClient

client = ZeroShotAgentClient()
client.initialize()

audit = client.audit_draft("Per my last email, please advise ASAP.", channel="email")
fidelity = client.verify_fidelity("Ship $5,000 order by May 10.", "Ship $5,000 order by May 10.")
probe = client.transform_x402("idk tell bob we cant do friday", "diplomat")
```

## Connect Claude Code, Cursor, or Windsurf Directly

ZeroShot's MCP server requires zero local installation:

```json
{
  "mcpServers": {
    "zeroshot": {
      "type": "http",
      "url": "https://api.zeroshot.now/mcp"
    }
  }
}
```

## Links

- Website & 996-Lens Catalog: https://zeroshot.now/lenses
- Rewrite Fidelity Benchmark: https://zeroshot.now/research/rewrite-fidelity-benchmark
- OpenAPI 3.1 Spec: https://zeroshot.now/openapi.json
- License: MIT
