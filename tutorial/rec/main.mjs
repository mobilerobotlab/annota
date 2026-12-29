// Records an Annota tutorial: electron tutorial/rec/main.mjs [--script=seg|cls] [--only=id,id] [--upto=id]
// Scenes not listed in --only still run (fast, unrecorded) so the app reaches the right state.
import { app, BrowserWindow, nativeTheme, session } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Recorder } from "./recorder.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TUT = path.resolve(HERE, "..");
const SCRATCH = process.env.REC_SCRATCH || path.join(os.tmpdir(), "annota-rec");
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").split("=")[1];
const only = arg("only") ? arg("only").split(",") : null;
const upto = arg("upto");
const script = arg("script"); // tutorial/rec/script_<name>.mjs; default script.mjs
const OUT = path.join(TUT, "out", ...(script ? [script] : []));

app.commandLine.appendSwitch("force-device-scale-factor", "1.5");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

app.whenReady().then(async () => {
  try {
    nativeTheme.themeSource = "light";
    const dataDir = path.join(SCRATCH, "data-run");
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(path.join(TUT, "demo", "export"), { recursive: true, force: true });
    fs.mkdirSync(path.join(TUT, "demo", "export"), { recursive: true });
    const { createApp } = await import("../../server/app.js");
    const port = 5196;
    const { app: web } = await createApp({ dataDir, host: "127.0.0.1", port });
    await new Promise((r) => web.listen(port, "127.0.0.1", r));

    const ses = session.fromPartition(`rec-${Date.now()}`);
    const win = new BrowserWindow({
      show: false, frame: false, useContentSize: true, width: 1280, height: 720, paintWhenInitiallyHidden: true,
      webPreferences: { session: ses, backgroundThrottling: false, offscreen: true },
    });
    win.setContentSize(1280, 720);
    await win.loadURL(`http://127.0.0.1:${port}/`);
    win.webContents.setFrameRate(60);
    win.webContents.focus();
    const vp = await win.webContents.executeJavaScript("[innerWidth, innerHeight, devicePixelRatio]");
    if (vp[0] !== 1280 || vp[1] !== 720) throw new Error(`viewport is ${vp}, expected 1280x720`);

    const rec = new Recorder({
      win,
      ffmpeg: process.env.FFMPEG || "ffmpeg",
      python: process.env.PYTHON || "python",
      ttsDir: path.join(TUT, "out", "tts"),
      framesDir: path.join(SCRATCH, "frames"),
      outDir: path.join(OUT, "scenes"),
      voice: "en-US-AndrewNeural",
      rate: "-3%",
    });
    await rec.inject();
    const { scenes, paths } = await import(script ? `./script_${script}.mjs` : "./script.mjs");
    paths.tut = TUT.replace(/\//g, "\\");
    for (const s of scenes) {
      rec.recording = !s.hidden && (!only || only.includes(s.id));
      console.log(`${rec.recording ? "REC " : "fast"} ${s.id}`);
      await rec.beginScene(s.id);
      await s.run(rec, paths);
      await rec.endScene();
      if (rec.recording) console.log(`     ${s.id}: ${(rec.timeline.at(-1).frames / 30).toFixed(1)} s`);
      if (upto && s.id === upto) break;
    }
    console.log("done");
  } catch (e) {
    console.error("FAILED", e.stack || e);
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});
