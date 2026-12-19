import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { makeImage, startServer, tempDir } from "./helpers.js";

const MCP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "mcp", "server.js");

describe("MCP server", () => {
  let s;
  let client;
  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError, res.content[0].text);
    return res;
  };
  const json = (res) => JSON.parse(res.content.find((c) => c.type === "text").text);

  before(async () => {
    s = await startServer();
    client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [MCP],
        env: { ...process.env, ANNOTA_URL: s.base.replace(/\/api$/, "") },
      }),
    );
  });

  after(async () => {
    await client.close();
    await s.stop();
  });

  test("lists its tools", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["create_project", "import_data", "view_image", "annotate_image", "auto_annotate", "generate_version", "export_version"]) {
      assert.ok(names.includes(n), n);
    }
  });

  test("an agent can create, import, look and annotate", async () => {
    const project = json(await call("create_project", { name: "Agent", type: "detection", classes: ["car"] }));
    const dir = await tempDir();
    await makeImage(path.join(dir, "street.jpg"), 400, 300, [{ x: 100, y: 120, w: 90, h: 50 }]);
    const imp = json(await call("import_data", { projectId: project.id, path: dir }));
    assert.equal(imp.result.added, 1);

    const { images } = json(await call("list_images", { projectId: project.id }));
    const id = images[0].id;
    await call("annotate_image", {
      projectId: project.id,
      imageId: id,
      mode: "replace",
      annotations: [{ className: "car", bbox: { x: 0.25, y: 0.4, w: 0.225, h: 1 / 6 } }],
      normalized: true,
    });
    const view = await call("view_image", { projectId: project.id, imageId: id, maxSize: 300 });
    assert.equal(view.content[0].type, "image");
    const info = json(view);
    assert.deepEqual(info.annotations[0].bbox, { x: 100, y: 120, w: 90, h: 50 });
    assert.equal(info.annotations[0].className, "car");

    const bad = await client.callTool({ name: "annotate_image", arguments: { projectId: project.id, imageId: id, annotations: [{ className: "bus", bbox: { x: 1, y: 1, w: 5, h: 5 } }] } });
    assert.ok(bad.isError);
    assert.match(bad.content[0].text, /unknown class "bus"/);
  });

  test("reports clearly when the app is not running", async () => {
    const c = new Client({ name: "test2", version: "1.0.0" });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [MCP], env: { ...process.env, ANNOTA_URL: "http://127.0.0.1:1" } }));
    const res = await c.callTool({ name: "list_projects", arguments: {} });
    assert.ok(res.isError);
    assert.match(res.content[0].text, /not running/);
    await c.close();
  });
});
