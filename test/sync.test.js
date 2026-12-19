import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import { describe, test } from "node:test";
import { DriveClient, DriveRemote, parseFolderId } from "../server/lib/drive/remote.js";
import { mergeProject, syncProject } from "../server/lib/drive/sync.js";
import { Store } from "../server/lib/store.js";
import { fakeDrive } from "./fake-drive.js";
import { makeImage, tempDir } from "./helpers.js";

async function newStore() {
  return new Store(await tempDir("annot-sync-"), new EventEmitter()).init();
}

describe("Google Drive team sync", () => {
  test("parses folder links", () => {
    assert.equal(parseFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing"), "1AbCdEfGhIjKlMnOp");
    assert.equal(parseFolderId("1AbCdEfGhIjKlMnOp"), "1AbCdEfGhIjKlMnOp");
    assert.equal(parseFolderId("not a link"), null);
  });

  test("two teammates exchange images, annotations and classes", async () => {
    const drive = fakeDrive();
    const client = new DriveClient(async () => "token", drive.fetchImpl);
    const remote = () => new DriveRemote(client, drive.root.id);

    // Alice creates the project and annotates an image
    const alice = await newStore();
    const project = await alice.createProject({ name: "Shared", type: "detection", classes: ["car"] });
    await alice.updateProject(project.id, { drive: { folderId: drive.root.id } });
    const imgFile = path.join(await tempDir(), "a.jpg");
    await makeImage(imgFile, 200, 100, [{ x: 10, y: 10, w: 50, h: 30 }]);
    const { record } = await alice.addImage(project.id, imgFile);
    await alice.updateImage(project.id, record.id, { annotations: [{ classId: 0, bbox: { x: 10, y: 10, w: 50, h: 30 } }] });
    const r1 = await syncProject(alice, project.id, remote());
    assert.equal(r1.uploaded, 3); // project.json, the image, its record
    assert.equal(r1.errors, 0);

    // Bob joins: same project id, empty local copy
    const bob = await newStore();
    await bob.createProject({ id: project.id, name: "Shared", type: "detection" });
    const r2 = await syncProject(bob, project.id, remote());
    assert.equal(r2.errors, 0);
    const bobImg = await bob.getImage(project.id, record.id);
    assert.equal(bobImg.annotations.length, 1);
    assert.deepEqual(bob.project(project.id).classes.map((c) => c.name), ["car"]);

    // Bob adds a box and a class, Alice approves meanwhile -> both changed the same record
    await bob.addClasses(project.id, ["truck"]);
    const truck = bob.project(project.id).classes.find((c) => c.name === "truck");
    await new Promise((r) => setTimeout(r, 5));
    await alice.updateImage(project.id, record.id, { status: "approved" });
    await new Promise((r) => setTimeout(r, 5));
    await bob.updateImage(project.id, record.id, {
      annotations: [...bobImg.annotations, { classId: truck.id, bbox: { x: 100, y: 20, w: 40, h: 40 } }],
    });
    await syncProject(bob, project.id, remote()); // Bob first: his newer record goes up
    const r3 = await syncProject(alice, project.id, remote());
    assert.equal(r3.conflicts.length, 1, "Alice's older edit is kept aside as a conflict");
    const aliceImg = await alice.getImage(project.id, record.id);
    assert.equal(aliceImg.annotations.length, 2, "newer edit (Bob) wins");
    assert.ok(alice.project(project.id).classes.some((c) => c.name === "truck"));

    // nothing left to do
    const r4 = await syncProject(alice, project.id, remote());
    assert.deepEqual([r4.uploaded, r4.downloaded, r4.merged], [0, 0, 0]);
  });

  test("project merge keeps classes from both sides", () => {
    const a = { updatedAt: "2026-01-01", classes: [{ id: 0, name: "car" }, { id: 5001, name: "bus" }], members: [{ email: "a@x" }] };
    const b = { updatedAt: "2026-01-02", classes: [{ id: 0, name: "Car" }, { id: 7002, name: "van" }], members: [{ email: "b@x" }] };
    const m = mergeProject(a, b);
    assert.deepEqual(m.classes.map((c) => c.name), ["Car", "van", "bus"]);
    assert.equal(m.members.length, 2);
  });
});
