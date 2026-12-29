import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

export const query = "nested worker starvation example";

// One request at a time. Notifications can arrive between responses.
export async function retrieve(configPath, pin) {
  const server = spawn(process.execPath, [
    "node_modules/@knolo/mcp/bin/knolo-mcp.mjs", "--config", configPath,
  ], { timeout: 30000, stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(server, "close");
  const replies = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const send = data => server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...data }) + "\n");
  let id = 0;
  async function request(method, params) {
    send({ method, params, id: ++id });
    for (;;) {
      const line = await replies.next();
      if (line.done) throw new Error(`MCP closed during ${method}`);
      const message = JSON.parse(line.value);
      if (message.id === undefined) continue;
      assert.equal(message.id, id);
      if (message.error) throw new Error(message.error.message);
      return message.result;
    }
  }
  async function tool(name, args) {
    const result = await request("tools/call", { name, arguments: args });
    assert(!result.isError && result.structuredContent, `${name} failed: ${result.content[0]?.text}`);
    return result.structuredContent;
  }

  try {
    await request("initialize", {
      protocolVersion: "2024-11-05",
      clientInfo: { name: "seatlock", version: "1.0.0" },
      capabilities: {},
    });
    send({ method: "notifications/initialized" });
    const imageId = "seatlock";
    const { results } = await tool("knolo_verify", { imageId });
    assert.equal(results.length, 1);
    const [mount] = results;
    assert(mount.valid && mount.imageId === imageId, "Invalid MCP mount");
    assert.equal(mount.byteSha256, pin.sha256);
    assert.equal(mount.stateRoot, pin.stateRoot);

    const { hits, receipts } = await tool("knolo_search", { query, limit: 8 });
    assert.equal(receipts.length, 1);
    const [{ receiptId, planRoot, resultRoot }] = receipts;
    assert.match(receiptId, /^qr_[0-9a-f]{24}$/);
    const records = [];
    for (const hit of hits) {
      assert.equal(hit.imageId, imageId);
      assert.equal(hit.stateRoot, pin.stateRoot);
      assert.equal(hit.receiptId, receiptId);
      assert.equal(hit.planRoot, planRoot);
      assert.equal(hit.resultRoot, resultRoot);
      const { objectId, start, end, stateRoot } = hit;
      records.push(await tool("knolo_get", { imageId, objectId, start, end, stateRoot }));
    }
    return { receiptId, records };
  } finally {
    server.stdin.end();
    await closed;
  }
}
