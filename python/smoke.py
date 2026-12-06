#!/usr/bin/env python3
"""Live smoke test for the Python MCP Streamable HTTP + x402 v2 starter."""

from __future__ import annotations

import base64
import json
import os
import sys

from client import ZeroShotAgentClient, decode_payment_required


def main() -> int:
    base = os.environ.get("ZEROSHOT_API_BASE", "https://api.zeroshot.now")
    client = ZeroShotAgentClient(base_url=base)
    print(f"ZeroShot Python MCP + x402 Smoke Test -> {base}\n")

    init = client.initialize()
    assert init["serverInfo"]["name"] == "zeroshot"
    print(f"[PASS] initialize -> server={init['serverInfo']['name']} protocol={init['protocolVersion']}")

    tools = client.list_tools()
    names = [t["name"] for t in tools]
    for req in ("audit_draft", "verify_fidelity", "suggest_lenses", "transform_text"):
        assert req in names, f"Missing tool: {req}"
    print(f"[PASS] tools/list -> {len(names)} tools")

    audit = client.audit_draft(
        "I hope this email finds you well! Let's delve into synergy on Friday for $12,500.",
        channel="email",
        audience="executive",
    )
    assert audit["slopScore"] > 0
    print(f"[PASS] audit_draft -> clarity={audit['clarityScore']} slop={audit['slopScore']}")

    fidelity = client.verify_fidelity(
        "We will not ship the $12,500 invoice before Friday at 3pm.",
        "We will ship the $12,000 invoice on Thursday at 3pm.",
    )
    assert fidelity["passed"] is False
    assert fidelity["negationWarning"] is True
    print(f"[PASS] verify_fidelity -> passed={fidelity['passed']} missing={fidelity['missingFacts']}")

    suggest = client.suggest_lenses("idk tell bob we cant do friday")
    assert len(suggest["suggestions"]) > 0
    print(f"[PASS] suggest_lenses -> top={suggest['suggestions'][0]['lens_id']}")

    x402 = client.transform_x402("idk tell bob we cant do friday", "diplomat")
    if x402["status"] == 402:
        challenge = x402["challenge"]
        assert challenge["x402Version"] == 2
        first = challenge["accepts"][0]
        print(f"[PASS] x402 402 PAYMENT-REQUIRED -> v2 network={first['network']} amount={first['amount']}")
    else:
        assert x402.get("cost_usd") == "0.000000"
        sample = base64.b64encode(
            json.dumps(
                {
                    "x402Version": 2,
                    "accepts": [{"scheme": "exact", "network": "eip155:8453", "amount": "1000"}],
                }
            ).encode("utf-8")
        ).decode("ascii")
        assert decode_payment_required(sample)["x402Version"] == 2
        print(f"[PASS] x402 probe -> HTTP {x402['status']} ($0 charged); verified v2 header decoder")

    print("\nAll Python MCP + x402 checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
