import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fakeDrive } from "./fake-drive.js";
import { makeImage, startServer, tempDir } from "./helpers.js";

/** A signed-in Google account for a test data folder (the fake Drive accepts any token). */
async function signIn(dataDir, email) {
  await fsp.mkdir(path.join(dataDir, "secrets"), { recursive: true });
  await fsp.writeFile(
    path.join(dataDir, "secrets", "google.json"),
    JSON.stringify({
      clientId: "test-client.apps.googleusercontent.com",
      clientSecret: "test-secret",
      tokens: { refresh_token: "r", access_token: "a", expires_at: Date.now() + 3600_000 },
      email,
      name: email.split("@")[0],
    }),
  );
}

describe("Team collaboration over the REST API", () => {
  const drive = fakeDrive();
  let alice;
  let bob;
  let pid;

  before(async () => {
    const aDir = await tempDir();
    const bDir = await tempDir();
    await signIn(aDir, "alice@example.com");
    await signIn(bDir, "bob@example.com");
    alice = await startServer({ dataDir: aDir, fetch: drive.fetchImpl });
    bob = await startServer({ dataDir: bDir, fetch: drive.fetchImpl });
  });

  after(async () => {
    await alice.stop();
    await bob.stop();
  });

  test("OAuth client setup and sign-in URL", async () => {
    const fresh = await startServer();
    try {
      assert.equal((await fresh.call("GET", "/drive/status")).configured, false);
      await assert.rejects(fresh.call("PUT", "/drive/client", { clientId: "x" }), /required/);
      const st = await fresh.call("PUT", "/drive/client", { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "s" });
      assert.equal(st.configured, true);
      assert.equal(st.connected, false);
      const { url } = await fresh.call("GET", "/drive/auth-url");
      const u = new URL(url);
      assert.equal(u.hostname, "accounts.google.com");
      assert.equal(u.searchParams.get("code_challenge_method"), "S256");
      assert.match(u.searchParams.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/api\/drive\/callback$/);
      const cb = await fetch(`${fresh.base}/drive/callback?code=x&state=forged`);
      assert.equal(cb.status, 400);
    } finally {
      await fresh.stop();
    }
  });

  test("Alice links a new Drive folder, syncs and invites Bob", async () => {
    assert.equal((await alice.call("GET", "/drive/status")).email, "alice@example.com");
    const { project } = await alice.call("POST", "/projects", { name: "Lot", type: "detection", classes: ["car"] });
    pid = project.id;
    const img = path.join(await tempDir(), "a.jpg");
    await makeImage(img, 200, 100);
    await alice.waitJob((await alice.call("POST", `/projects/${pid}/import-path`, { path: img })).job);
    const { images } = await alice.call("GET", `/projects/${pid}/images`);
    await alice.call("PATCH", `/projects/${pid}/images/${images[0].id}`, { annotations: [{ className: "car", bbox: { x: 5, y: 5, w: 50, h: 40 } }] });

    const st = await alice.call("POST", `/projects/${pid}/drive/link`, { create: true });
    assert.ok(st.drive.folderId);
    const sync = await alice.waitJob((await alice.call("POST", `/projects/${pid}/drive/sync`)).job);
    assert.equal(sync.state, "done", sync.message);
    assert.equal(sync.result.uploaded, 3);

    await assert.rejects(alice.call("POST", `/projects/${pid}/drive/share`, { email: "not-an-email" }), /valid e-mail/);
    const { members } = await alice.call("POST", `/projects/${pid}/drive/share`, { email: "bob@example.com", role: "writer" });
    assert.deepEqual(members.map((m) => m.email).sort(), ["alice@example.com", "bob@example.com"]);
    const folder = drive.files.get(st.drive.folderId);
    assert.equal(folder.permissions[0].emailAddress, "bob@example.com");
  });

  test("Bob joins with the folder link and gets the annotated image", async () => {
    const { drive: d } = (await alice.call("GET", `/projects/${pid}`)).project;
    const out = await bob.call("POST", "/drive/join", { folder: d.folderUrl });
    assert.equal(out.existed, false);
    const job = await bob.waitJob(out.job);
    assert.equal(job.state, "done", job.message);
    const { images } = await bob.call("GET", `/projects/${pid}/images`);
    assert.equal(images.length, 1);
    assert.equal(images[0].annotationCount, 1);
    // joining again re-syncs the existing copy
    const again = await bob.call("POST", "/drive/join", { folder: d.folderId });
    assert.equal(again.existed, true);
    await bob.waitJob(again.job);
  });

  test("changes travel both ways and unlink stops sharing", async () => {
    const { images } = await bob.call("GET", `/projects/${pid}/images`);
    await bob.call("PATCH", `/projects/${pid}/images/${images[0].id}`, { status: "approved" });
    await bob.waitJob((await bob.call("POST", `/projects/${pid}/drive/sync`)).job);
    const r = await alice.waitJob((await alice.call("POST", `/projects/${pid}/drive/sync`)).job);
    assert.equal(r.result.downloaded, 1);
    const { image } = await alice.call("GET", `/projects/${pid}/images/${images[0].id}`);
    assert.equal(image.status, "approved");

    await alice.call("POST", `/projects/${pid}/drive/unlink`);
    await assert.rejects(alice.call("POST", `/projects/${pid}/drive/sync`), /not linked/);
    await alice.call("POST", "/drive/disconnect");
    assert.equal((await alice.call("GET", "/drive/status")).connected, false);
  });
});
