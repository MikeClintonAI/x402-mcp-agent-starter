"""Zero-dependency MCP Streamable HTTP (2026-07-28) + x402 v2 USDC Python client.

Pre-wired against https://api.zeroshot.now/mcp and https://api.zeroshot.now/v1/agent/transform.
Uses Python standard library only (Python 3.10+).
"""

from __future__ import annotations

import os
import re

import base64
import json
import urllib.error
import urllib.request
import uuid
from typing import Any, Callable

DEFAULT_API_BASE = "https://api.zeroshot.now"
MCP_PROTOCOL_VERSION = "2026-07-28"


def parse_mcp_body(raw: str, content_type: str = "") -> dict[str, Any]:
    """Parse JSON or MCP Streamable HTTP SSE (`event: message\\ndata: {...}`)."""
    trimmed = raw.strip()
    if (
        "text/event-stream" in content_type
        or trimmed.startswith("event:")
        or trimmed.startswith("data:")
    ):
        data_lines = [
            line[5:].strip()
            for line in trimmed.splitlines()
            if line.startswith("data:") and line[5:].strip()
        ]
        if not data_lines:
            raise ValueError(f"Empty SSE stream from MCP server: {trimmed[:200]}")
        return json.loads(data_lines[-1])
    return json.loads(trimmed)


def decode_payment_required(header_value: str) -> dict[str, Any]:
    """Decode base64-encoded x402 v2 `PAYMENT-REQUIRED` header."""
    decoded = base64.b64decode(header_value.strip()).decode("utf-8")
    return json.loads(decoded)


class ZeroShotAgentClient:
    """Stateless Streamable HTTP MCP + x402 v2 client for ZeroShot."""

    def __init__(
        self,
        base_url: str = DEFAULT_API_BASE,
        bearer_token: str | None = None,
        timeout: float = 20.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token
        self.timeout = timeout
        self._rpc_id = 1

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "x402-mcp-agent-starter-py/1.0.0",
        }
        if self.bearer_token:
            headers["Authorization"] = f"Bearer {self.bearer_token}"
        if extra:
            headers.update(extra)
        return headers

    def mcp_request(self, method: str, params: dict[str, Any] | None = None) -> Any:
        body_params: dict[str, Any] = dict(params or {})
        extra = {"Accept": "application/json, text/event-stream"}
        if method != "initialize":
            extra["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION
            extra["Mcp-Method"] = method
            if isinstance(body_params.get("name"), str) and body_params["name"]:
                extra["Mcp-Name"] = body_params["name"]
            meta = dict(body_params.get("_meta") or {})
            meta.setdefault("io.modelcontextprotocol/protocolVersion", MCP_PROTOCOL_VERSION)
            meta.setdefault("io.modelcontextprotocol/clientCapabilities", {})
            meta.setdefault(
                "io.modelcontextprotocol/clientInfo",
                {"name": "x402-mcp-agent-starter-py", "version": "1.0.0"},
            )
            body_params["_meta"] = meta

        payload = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": self._rpc_id,
                "method": method,
                "params": body_params,
            }
        ).encode("utf-8")
        self._rpc_id += 1

        req = urllib.request.Request(
            f"{self.base_url}/mcp",
            data=payload,
            method="POST",
            headers=self._headers(extra),
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            body = resp.read().decode("utf-8")
            content_type = resp.headers.get("Content-Type", "")
            rpc = parse_mcp_body(body, content_type)
            if "error" in rpc and rpc["error"] is not None:
                raise RuntimeError(f"MCP JSON-RPC error: {rpc['error']}")
            return rpc.get("result")

    def initialize(
        self,
        client_name: str = "x402-mcp-agent-starter-py",
        client_version: str = "1.0.0",
    ) -> dict[str, Any]:
        return self.mcp_request(
            "initialize",
            {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": client_name, "version": client_version},
            },
        )

    def list_tools(self) -> list[dict[str, Any]]:
        return self.mcp_request("tools/list", {}).get("tools", [])

    def call_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        result = self.mcp_request("tools/call", {"name": name, "arguments": arguments})
        if isinstance(result, dict) and "structuredContent" in result:
            return result["structuredContent"]
        content = result.get("content", []) if isinstance(result, dict) else []
        for item in content:
            if item.get("type") == "text" and item.get("text"):
                try:
                    return json.loads(item["text"])
                except json.JSONDecodeError:
                    return {"text": item["text"]}
        return result

    def audit_draft(
        self, text: str, channel: str | None = None, audience: str | None = None
    ) -> dict[str, Any]:
        args: dict[str, Any] = {"text": text}
        if channel:
            args["channel"] = channel
        if audience:
            args["audience"] = audience
        return self.call_tool("audit_draft", args)

    def verify_fidelity(self, original: str, rewritten: str) -> dict[str, Any]:
        return self.call_tool(
            "verify_fidelity", {"original": original, "rewritten": rewritten}
        )

    def suggest_lenses(self, text: str) -> dict[str, Any]:
        return self.call_tool("suggest_lenses", {"text": text})

    def search_lenses(self, query: str, limit: int = 8) -> dict[str, Any]:
        return self.call_tool("search_lenses", {"query": query, "limit": limit})

    def try_transform(self, text: str, lens_id: str = "polish") -> dict[str, Any]:
        """Call free try-before-you-buy sandbox endpoint (`POST /v1/agent/try`)."""
        req = urllib.request.Request(
            f"{self.base_url}/v1/agent/try",
            data=json.dumps({"text": text, "lensId": lens_id}).encode("utf-8"),
            method="POST",
            headers=self._headers(),
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return {"status": resp.status, "ok": True, "body": json.loads(resp.read().decode("utf-8"))}
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                parsed = {"raw": raw}
            return {"status": err.code, "ok": False, "body": parsed}

    def transform_x402(
        self,
        text: str,
        lens_id: str,
        signer: Callable[[dict[str, Any]], str] | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Execute x402 v2 payment challenge and optional signed retry."""
        key = idempotency_key or f"zs-{uuid.uuid4()}"
        payload = json.dumps({"text": text, "lensId": lens_id}).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/v1/agent/transform",
            data=payload,
            method="POST",
            headers=self._headers({"Idempotency-Key": key}),
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return {
                    "status": resp.status,
                    "paid": True,
                    "data": json.loads(resp.read().decode("utf-8")),
                    "cost_usd": resp.headers.get("X-ZeroShot-Cost-Usd"),
                    "fidelity_passed": resp.headers.get("X-ZeroShot-Fidelity-Passed"),
                }
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8", errors="replace")
            if err.code == 402:
                header = err.headers.get("PAYMENT-REQUIRED")
                challenge = (
                    decode_payment_required(header) if header else json.loads(raw)
                )
                if signer is None:
                    return {
                        "status": 402,
                        "paid": False,
                        "challenge": challenge,
                        "idempotency_key": key,
                    }
                # Safety guard: validate EVERY present amount field (amount & maxAmountRequired),
                # bind each allowed network strictly to its canonical USDC asset contract, validate payTo,
                # and pass ONLY the single validated term to the signer.
                max_micros = int(os.environ.get("ZEROSHOT_MAX_PAYMENT_MICROS", "50000"))
                default_net_assets = {
                    "eip155:8453": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
                    "eip155:84532": "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
                }
                allowed_nets = {
                    n.strip()
                    for n in os.environ.get("ZEROSHOT_ALLOWED_NETWORKS", "eip155:8453,eip155:84532").split(",")
                    if n.strip()
                }
                custom_assets_env = os.environ.get("ZEROSHOT_ALLOWED_ASSETS", "").strip()
                custom_allowed_assets = (
                    {a.strip().lower() for a in custom_assets_env.split(",") if a.strip()}
                    if custom_assets_env
                    else None
                )
                expected_pay_to = os.environ.get("ZEROSHOT_EXPECTED_PAYTO", "").strip().lower()
                accepts = challenge.get("accepts") if isinstance(challenge, dict) else None
                if not isinstance(accepts, list) or not accepts:
                    raise ValueError("x402 safety guard: challenge missing accepts[] terms")
                term = accepts[0]
                amount_candidates = [
                    str(v).strip()
                    for v in (term.get("amount"), term.get("maxAmountRequired"))
                    if v is not None and str(v).strip() != ""
                ]
                if not amount_candidates:
                    raise ValueError("x402 safety guard: payment term missing amount/maxAmountRequired")
                for cand in amount_candidates:
                    if not re.fullmatch(r"[0-9]+", cand):
                        raise ValueError(f"x402 safety guard: invalid non-integer amount {cand!r}")
                    amt = int(cand)
                    if amt <= 0 or amt > max_micros:
                        raise ValueError(f"x402 safety guard: requested amount {amt} exceeds max {max_micros} micro-units")
                net = term.get("network")
                if not net or net not in allowed_nets:
                    raise ValueError(f"x402 safety guard: missing or disallowed network {net!r}")
                asset = str(term.get("asset") or "").strip().lower()
                expected_asset = default_net_assets.get(net)
                asset_ok = (
                    asset in custom_allowed_assets
                    if custom_allowed_assets is not None
                    else bool(expected_asset and asset == expected_asset)
                )
                if not asset or not asset_ok:
                    raise ValueError(f"x402 safety guard: asset {asset!r} not allowed for network {net!r}")
                pay_to = str(term.get("payTo") or "").strip().lower()
                if not re.fullmatch(r"0x[0-9a-f]{40}", pay_to):
                    raise ValueError(f"x402 safety guard: invalid payTo address {pay_to!r}")
                if expected_pay_to and pay_to != expected_pay_to:
                    raise ValueError(f"x402 safety guard: payTo {pay_to} does not match expected {expected_pay_to}")
                validated_challenge = dict(challenge)
                validated_challenge["accepts"] = [term]
                signature = signer(validated_challenge)
                retry_req = urllib.request.Request(
                    f"{self.base_url}/v1/agent/transform",
                    data=payload,
                    method="POST",
                    headers=self._headers(
                        {"Idempotency-Key": key, "PAYMENT-SIGNATURE": signature}
                    ),
                )
                with urllib.request.urlopen(retry_req, timeout=self.timeout) as retry_resp:
                    return {
                        "status": retry_resp.status,
                        "paid": True,
                        "data": json.loads(retry_resp.read().decode("utf-8")),
                        "payment_response": retry_resp.headers.get("PAYMENT-RESPONSE"),
                        "cost_usd": retry_resp.headers.get("X-ZeroShot-Cost-Usd"),
                        "tx_hash": retry_resp.headers.get("X-ZeroShot-Tx-Hash"),
                        "fidelity_passed": retry_resp.headers.get("X-ZeroShot-Fidelity-Passed"),
                    }
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                parsed = {"raw": raw}
            return {
                "status": err.code,
                "paid": False,
                "data": parsed,
                "cost_usd": err.headers.get("X-ZeroShot-Cost-Usd"),
                "idempotency_key": key,
            }
