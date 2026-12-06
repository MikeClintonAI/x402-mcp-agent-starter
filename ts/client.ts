/**
 * Zero-dependency MCP Streamable HTTP (2026-07-28) + x402 v2 USDC Agent Client.
 * Pre-wired for https://api.zeroshot.now/mcp and https://api.zeroshot.now/v1/agent/transform.
 */

export const DEFAULT_API_BASE = "https://api.zeroshot.now";
export const MCP_PROTOCOL_VERSION = "2026-07-28";

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

export interface PaymentRequirement {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

export interface X402PaymentRequired {
  x402Version: number;
  error?: string;
  resource?: {
    url: string;
    description?: string;
    mimeType?: string;
    serviceName?: string;
    tags?: string[];
  };
  accepts: PaymentRequirement[];
  extensions?: Record<string, unknown>;
}

export type X402Signer = (challenge: X402PaymentRequired) => Promise<string>;

/**
 * Parses either raw JSON or MCP Streamable HTTP SSE (`event: message\ndata: {...}`).
 */
export function parseMcpBody<T = unknown>(raw: string, contentType = ""): JsonRpcResponse<T> {
  const trimmed = raw.trim();
  if (contentType.includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length === 0) {
      throw new Error(`Empty SSE stream from MCP server: ${trimmed.slice(0, 200)}`);
    }
    return JSON.parse(dataLines[dataLines.length - 1]) as JsonRpcResponse<T>;
  }
  return JSON.parse(trimmed) as JsonRpcResponse<T>;
}

/**
 * Decodes a base64-encoded x402 v2 `PAYMENT-REQUIRED` response header.
 */
export function decodePaymentRequiredHeader(headerValue: string): X402PaymentRequired {
  const json = Buffer.from(headerValue.trim(), "base64").toString("utf8");
  return JSON.parse(json) as X402PaymentRequired;
}

export class ZeroShotAgentClient {
  private readonly baseUrl: string;
  private readonly bearerToken?: string;
  private rpcId = 1;

  constructor(options: { baseUrl?: string; bearerToken?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_API_BASE).replace(/\/+$/, "");
    this.bearerToken = options.bearerToken;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const base: Record<string, string> = {
      "Content-Type": "application/json",
      ...extra,
    };
    if (this.bearerToken) {
      base.Authorization = `Bearer ${this.bearerToken}`;
    }
    return base;
  }

  async mcpRequest<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options: { protocolVersion?: string; clientName?: string; clientVersion?: string } = {},
  ): Promise<T> {
    const id = this.rpcId++;
    const protocolVersion = options.protocolVersion ?? MCP_PROTOCOL_VERSION;
    const extraHeaders: Record<string, string> = {
      Accept: "application/json, text/event-stream",
    };
    const bodyParams: Record<string, unknown> = { ...params };
    // Per MCP 2026-07-28 stateless Streamable HTTP spec, omit MCP-Protocol-Version on legacy
    // `initialize` handshakes and attach the `_meta` envelope on stateless 2026-07-28 requests.
    if (method !== "initialize") {
      extraHeaders["MCP-Protocol-Version"] = protocolVersion;
      if (protocolVersion === "2026-07-28") {
        extraHeaders["Mcp-Method"] = method;
        if (typeof params.name === "string" && params.name.length > 0) {
          extraHeaders["Mcp-Name"] = params.name;
        }
        bodyParams._meta = {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": {
            name: options.clientName ?? "x402-mcp-agent-starter",
            version: options.clientVersion ?? "1.0.0",
          },
          ...((params._meta as Record<string, unknown> | undefined) ?? {}),
        };
      }
    }
    const res = await fetch(`${this.baseUrl}/mcp`, {
      method: "POST",
      headers: this.headers(extraHeaders),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params: bodyParams }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const rpc = parseMcpBody<T>(text, res.headers.get("content-type") ?? "");
    if (rpc.error) {
      throw new Error(`MCP JSON-RPC error ${rpc.error.code}: ${rpc.error.message}`);
    }
    return rpc.result as T;
  }

  initialize(clientName = "x402-mcp-agent-starter", clientVersion = "1.0.0") {
    return this.mcpRequest("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: clientName, version: clientVersion },
    });
  }

  listTools() {
    return this.mcpRequest<{ tools: Array<{ name: string; description: string }> }>("tools/list", {});
  }

  async callTool<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    const result = await this.mcpRequest<{
      content?: Array<{ type: string; text?: string }>;
      structuredContent?: T;
      isError?: boolean;
    }>("tools/call", { name, arguments: args });

    if (result.structuredContent) {
      return result.structuredContent;
    }
    const textItem = result.content?.find((item) => item.type === "text" && item.text);
    if (textItem?.text) {
      try {
        return JSON.parse(textItem.text) as T;
      } catch {
        return { text: textItem.text } as unknown as T;
      }
    }
    return result as unknown as T;
  }

  auditDraft(text: string, options: { channel?: string; audience?: string } = {}) {
    return this.callTool("audit_draft", { text, ...options });
  }

  verifyFidelity(original: string, rewritten: string) {
    return this.callTool("verify_fidelity", { original, rewritten });
  }

  suggestLenses(text: string) {
    return this.callTool("suggest_lenses", { text });
  }

  searchLenses(query: string, limit = 8) {
    return this.callTool("search_lenses", { query, limit });
  }

  /**
   * Free sandbox try-before-you-buy endpoint (`POST /v1/agent/try`).
   */
  async tryTransform(text: string, lensId = "polish") {
    const res = await fetch(`${this.baseUrl}/v1/agent/try`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ text, lensId }),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, body };
  }

  /**
   * x402 v2 pay-per-call transform (`POST /v1/agent/transform`).
   * 1. Sends an unpaid request to obtain the authoritative 402 `PAYMENT-REQUIRED` challenge.
   * 2. If `signer` is provided, signs the challenge and retries with `PAYMENT-SIGNATURE` + `Idempotency-Key`.
   * 3. Settlement happens ONLY on a fidelity-verified rewrite ($0 charged on 422/5xx).
   */
  async transformWithX402(
    text: string,
    lensId: string,
    options: { signer?: X402Signer; idempotencyKey?: string } = {},
  ) {
    const idempotencyKey = options.idempotencyKey ?? `zs-${crypto.randomUUID()}`;
    const first = await fetch(`${this.baseUrl}/v1/agent/transform`, {
      method: "POST",
      headers: this.headers({ "Idempotency-Key": idempotencyKey }),
      body: JSON.stringify({ text, lensId }),
    });

    if (first.ok) {
      return {
        status: first.status,
        paid: true,
        data: await first.json(),
        costUsd: first.headers.get("x-zeroshot-cost-usd"),
        fidelityPassed: first.headers.get("x-zeroshot-fidelity-passed"),
      };
    }

    if (first.status === 402) {
      const headerChallenge = first.headers.get("payment-required");
      const challenge = headerChallenge
        ? decodePaymentRequiredHeader(headerChallenge)
        : ((await first.json()) as X402PaymentRequired);

      if (!options.signer) {
        return { status: 402, paid: false, challenge, idempotencyKey };
      }

      // Safety guard: validate EVERY present amount field (amount & maxAmountRequired),
      // bind each allowed network strictly to its canonical USDC asset contract, validate payTo,
      // and pass ONLY the single validated term to the signer.
      const maxMicros = BigInt(process.env.ZEROSHOT_MAX_PAYMENT_MICROS || "50000");
      const defaultNetworkAssets: Record<string, string> = {
        "eip155:8453": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        "eip155:84532": "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
      };
      const allowedNetworks = new Set(
        (process.env.ZEROSHOT_ALLOWED_NETWORKS || "eip155:8453,eip155:84532")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      const customAllowedAssets = process.env.ZEROSHOT_ALLOWED_ASSETS
        ? new Set(
            process.env.ZEROSHOT_ALLOWED_ASSETS.split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean),
          )
        : null;
      const expectedPayTo = (process.env.ZEROSHOT_EXPECTED_PAYTO || "").trim().toLowerCase();
      const rawChallenge = challenge as {
        accepts?: Array<{
          maxAmountRequired?: string;
          amount?: string;
          network?: string;
          asset?: string;
          payTo?: string;
        }>;
      };
      const accepts = Array.isArray(rawChallenge?.accepts) ? rawChallenge.accepts : [];
      if (!accepts.length) {
        throw new Error("x402 safety guard: payment challenge missing accepts[] terms");
      }
      const term = accepts[0];
      const amountCandidates = [term.amount, term.maxAmountRequired].filter(
        (v): v is string => v !== undefined && v !== null && String(v).trim() !== "",
      );
      if (!amountCandidates.length) {
        throw new Error("x402 safety guard: payment term missing amount/maxAmountRequired");
      }
      for (const candidate of amountCandidates) {
        if (!/^[0-9]+$/.test(String(candidate).trim())) {
          throw new Error(`x402 safety guard: invalid non-integer amount "${candidate}"`);
        }
        const amt = BigInt(String(candidate).trim());
        if (amt <= 0n || amt > maxMicros) {
          throw new Error(`x402 safety guard: requested amount ${amt} exceeds max ${maxMicros} micro-units`);
        }
      }
      if (!term.network || !allowedNetworks.has(term.network)) {
        throw new Error(`x402 safety guard: missing or disallowed network "${term.network ?? ""}"`);
      }
      const asset = String(term.asset ?? "").trim().toLowerCase();
      const expectedNetAsset = defaultNetworkAssets[term.network];
      const assetAllowed = customAllowedAssets
        ? customAllowedAssets.has(asset)
        : Boolean(expectedNetAsset && asset === expectedNetAsset);
      if (!asset || !assetAllowed) {
        throw new Error(`x402 safety guard: asset "${term.asset ?? ""}" not allowed for network "${term.network}"`);
      }
      const payTo = String(term.payTo ?? "").trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(payTo)) {
        throw new Error(`x402 safety guard: invalid payTo address "${term.payTo ?? ""}"`);
      }
      if (expectedPayTo && payTo !== expectedPayTo) {
        throw new Error(`x402 safety guard: payTo ${payTo} does not match expected ${expectedPayTo}`);
      }
      const validatedChallenge = { ...challenge, accepts: [term] };
      const signature = await options.signer(validatedChallenge);
      const retry = await fetch(`${this.baseUrl}/v1/agent/transform`, {
        method: "POST",
        headers: this.headers({
          "Idempotency-Key": idempotencyKey,
          "PAYMENT-SIGNATURE": signature,
        }),
        body: JSON.stringify({ text, lensId }),
      });

      return {
        status: retry.status,
        paid: retry.ok,
        data: await retry.json().catch(() => ({})),
        paymentResponse: retry.headers.get("payment-response"),
        costUsd: retry.headers.get("x-zeroshot-cost-usd"),
        txHash: retry.headers.get("x-zeroshot-tx-hash"),
        fidelityPassed: retry.headers.get("x-zeroshot-fidelity-passed"),
      };
    }

    return {
      status: first.status,
      paid: false,
      data: await first.json().catch(() => ({})),
      idempotencyKey,
    };
  }
}
