# Pair GeminiX Mobile

1. Approve a trusted workspace. Enable Mobile bridge and only the needed file or terminal permissions in Settings.
2. Select the root in the header. Choose individual tools in Mobile Bridge & MCP. Leave Read only enabled to permit selected list, search and read calls without recurring confirmation. Turning it off requires native confirmation for each allowed call.
3. Start the bridge. Loopback is the default. A phone needs a tunnel or explicit LAN access. LAN listens on all IPv4 interfaces and displays the detected local address. Use an isolated trusted network. Plain HTTP does not encrypt traffic. Never forward this port publicly.
4. Scan within 120 seconds. The QR encodes `geminix://pair?host=<host>&port=<port>&code=<one-time-code>`. Stop and restart for a new code. Stopping revokes access. Only one pairing can be active.

## Client contract

POST JSON to /pair on the displayed host and port with a code field. Store the returned token in the mobile OS credential store. Send Authorization with the Bearer scheme on POST /mcp. Use the exact Host including port. Browser Origin headers are rejected. A shared window allows 30 authentication attempts or calls per minute.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"GeminiX Mobile","version":"0.1.0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list","arguments":{"path":"."}}}
{"jsonrpc":"2.0","id":4,"method":"bridge/rotate"}
```

Send each object separately. Use Accept application/json or text/event-stream for a single SSE result. Rotate before one hour and atomically replace the stored token. Rotation invalidates the previous bearer. The desktop stores only a SHA-256 digest. Restart after expiration.

## Private remote access

Keep loopback binding. Use Tailscale with device ACLs and a private HTTPS reverse proxy, or use Cloudflare Tunnel protected by Access with a policy limited to approved identities. Route only /pair and /mcp, preserve the Authorization header and configure the upstream Host as 127.0.0.1 with the displayed port. The mobile client must support an HTTPS endpoint override and complete any proxy authentication. The QR still identifies the local listener. Without an endpoint override use a private local port forward. Never paste the QR code into a third-party decoder.

## External MCP

Enter an absolute, standalone stdio executable path with optional non-secret arguments or an HTTPS Streamable HTTP endpoint supporting JSON or SSE. Do not enter credentials. In live mode approve discovery, then ask Gemini to use a discovered method. The connection remains open until disabled, restarted, disconnected or closed. Review each invocation separately. Legacy split-endpoint SSE servers and OAuth onboarding are outside this build.
