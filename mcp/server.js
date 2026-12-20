#!/usr/bin/env node
/**
 * MCP server for Annota: lets AI agents (Claude Code, Claude Desktop, any MCP client) create projects,
 * import data, look at images, write annotations, run auto-labeling, and build and export dataset versions.
 *
 * It talks to a running Annota over its REST API (ANNOTA_URL, default http://127.0.0.1:5180),
 * so everything an agent does shows up live in the browser UI and goes through the same validation.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.ANNOTA_URL || process.env.ANNOTATION_TOOL_URL || "http://127.0.0.1:5180").replace(/\/$/, "") + "/api";

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Annota is not running at ${BASE.replace(/\/api$/, "")}. Start the Annota app, or run "npm start" in its folder.`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(json.error || `${method} ${path} failed with ${res.status}`);
  return json;
}

async function waitJob(job, timeoutMs = 10 * 60_000) {
  const t0 = Date.now();
  let j = job;
  while (j.state === "running" && Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 500));
    j = (await api("GET", `/jobs/${job.id}`)).job;
  }
  return j;
}

const text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });

/** Registers a tool whose handler errors become MCP tool errors (so the agent can read and recover). */
function tool(server, name, description, inputSchema, fn) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    try {
      return await fn(args);
    } catch (err) {
      return { isError: true, content: [{ type: "text", text: `Error: ${err.message}` }] };
    }
  });
}

const box = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const annotation = z.object({
  className: z.string().optional().describe("class name (or give classId)"),
  classId: z.number().optional(),
  bbox: box.optional().describe("box: top-left x, y and width, height"),
  points: z.array(z.tuple([z.number(), z.number()])).optional().describe("polygon points [[x, y], ...]"),
});

const server = new McpServer({ name: "annota", version: "0.1.0" });

tool(server, "list_projects", "List annotation projects with their classes and progress.", {}, async () => {
  const { projects } = await api("GET", "/projects");
  return text(
    projects.map((p) => ({
      id: p.id,
      name: p.name,
      type: p.type,
      classes: p.classes.map((c) => `${c.id}:${c.name}`),
      images: p.stats.images,
      byStatus: p.stats.byStatus,
    })),
  );
});

tool(
  server,
  "create_project",
  "Create a project. type: detection (boxes), segmentation (polygons) or classification (image tags).",
  {
    name: z.string(),
    type: z.enum(["detection", "segmentation", "classification"]).default("detection"),
    classes: z.array(z.string()).default([]),
    multiLabel: z.boolean().optional().describe("classification only: allow several tags per image"),
  },
  async (a) => text((await api("POST", "/projects", a)).project),
);

tool(
  server,
  "get_project",
  "Project details: classes (with ids), auto-label settings, members and statistics per status, split and class.",
  { projectId: z.string() },
  async ({ projectId }) => text(await api("GET", `/projects/${projectId}`)),
);

tool(
  server,
  "add_classes",
  "Add classes to a project (existing names are returned unchanged).",
  { projectId: z.string(), names: z.array(z.string()).min(1) },
  async ({ projectId, names }) => text((await api("POST", `/projects/${projectId}/classes`, { classes: names })).classes),
);

tool(
  server,
  "import_data",
  "Import images or a labelled dataset from a folder or .zip on this computer (YOLO, COCO, Pascal VOC, class folders or plain images; detected automatically). Waits until done.",
  {
    projectId: z.string(),
    path: z.string().describe("absolute path to a folder, image or .zip"),
    format: z.enum(["auto", "yolo", "coco", "voc", "folders", "images"]).default("auto"),
  },
  async ({ projectId, path, format }) => {
    const { job } = await api("POST", `/projects/${projectId}/import-path`, { path, format });
    const done = await waitJob(job);
    return text({ state: done.state, message: done.message, result: done.result, errors: done.errors.slice(0, 20) });
  },
);

tool(
  server,
  "list_images",
  "List images of a project (id, file name, size, status, annotation count). Filter by status (unannotated, annotated, approved, rejected; comma separated), split, classId or file name search.",
  {
    projectId: z.string(),
    status: z.string().optional(),
    split: z.enum(["train", "valid", "test", "none"]).optional(),
    classId: z.number().optional(),
    search: z.string().optional(),
    limit: z.number().default(50),
    offset: z.number().default(0),
  },
  async ({ projectId, ...f }) => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    const { total, images } = await api("GET", `/projects/${projectId}/images?${q}`);
    return text({
      total,
      images: images.map((i) => ({
        id: i.id,
        name: i.originalName,
        width: i.width,
        height: i.height,
        status: i.status,
        split: i.split,
        annotations: i.annotationCount,
      })),
    });
  },
);

tool(
  server,
  "view_image",
  "Look at an image with its current annotations drawn on it (numbered, coloured by class) and a pixel grid labelled in ORIGINAL image pixels. Also returns the annotations as JSON. Use it before and after annotating.",
  {
    projectId: z.string(),
    imageId: z.string(),
    maxSize: z.number().default(1024).describe("longest side of the returned picture"),
    grid: z.boolean().default(true),
  },
  async ({ projectId, imageId, maxSize, grid }) => {
    const { image } = await api("GET", `/projects/${projectId}/images/${imageId}`);
    const res = await fetch(`${BASE}/projects/${projectId}/images/${imageId}/render?max=${maxSize}&grid=${grid}`);
    if (!res.ok) throw new Error(`could not render image (${res.status})`);
    const data = Buffer.from(await res.arrayBuffer()).toString("base64");
    const { project } = await api("GET", `/projects/${projectId}`);
    const name = (id) => project.classes.find((c) => c.id === id)?.name;
    return {
      content: [
        { type: "image", data, mimeType: "image/jpeg" },
        {
          type: "text",
          text: JSON.stringify(
            {
              id: image.id,
              name: image.originalName,
              width: image.width,
              height: image.height,
              status: image.status,
              tags: image.tags.map(name),
              annotations: image.annotations.map((a, i) => ({
                index: i,
                className: name(a.classId),
                ...(a.type === "polygon" ? { points: a.points } : { bbox: a.bbox }),
                ...(a.confidence != null ? { confidence: a.confidence } : {}),
              })),
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

tool(
  server,
  "annotate_image",
  "Write annotations for one image. Coordinates are original image pixels (bbox = top-left x, y, width, height) unless normalized=true (0..1). mode 'replace' sets the full list, 'append' adds to existing ones, 'remove' deletes the annotations at the given indexes. For classification projects pass tags (class names).",
  {
    projectId: z.string(),
    imageId: z.string(),
    mode: z.enum(["replace", "append", "remove"]).default("append"),
    annotations: z.array(annotation).default([]),
    removeIndexes: z.array(z.number()).optional(),
    normalized: z.boolean().default(false),
    tags: z.array(z.string()).optional(),
    status: z.enum(["unannotated", "annotated", "approved", "rejected"]).optional(),
  },
  async ({ projectId, imageId, mode, annotations, removeIndexes, normalized, tags, status }) => {
    const { image } = await api("GET", `/projects/${projectId}/images/${imageId}`);
    const scaled = annotations.map((a) => {
      if (!normalized) return a;
      const W = image.width;
      const H = image.height;
      return {
        ...a,
        ...(a.bbox ? { bbox: { x: a.bbox.x * W, y: a.bbox.y * H, w: a.bbox.w * W, h: a.bbox.h * H } } : {}),
        ...(a.points ? { points: a.points.map(([x, y]) => [x * W, y * H]) } : {}),
      };
    });
    let list = image.annotations;
    if (mode === "replace") list = scaled;
    else if (mode === "append") list = [...list, ...scaled];
    else list = list.filter((_, i) => !(removeIndexes || []).includes(i));
    const patch = { annotations: list.map((a) => ({ ...a, source: a.source || "agent" })) };
    if (tags) patch.tags = tags;
    if (status) patch.status = status;
    const { image: out } = await api("PATCH", `/projects/${projectId}/images/${imageId}`, patch);
    return text({ id: out.id, status: out.status, annotations: out.annotations.length, tags: out.tags });
  },
);

tool(
  server,
  "set_image_status",
  "Set the review status of images (annotated, approved, rejected, unannotated), and optionally the split or assignee.",
  {
    projectId: z.string(),
    imageIds: z.array(z.string()).min(1),
    status: z.enum(["unannotated", "annotated", "approved", "rejected"]).optional(),
    split: z.enum(["train", "valid", "test"]).optional(),
    assignee: z.string().optional(),
  },
  async ({ projectId, imageIds, ...patch }) => text(await api("POST", `/projects/${projectId}/images-bulk`, { ids: imageIds, patch })),
);

tool(
  server,
  "auto_annotate",
  "Run the project's auto-label model. Give imageId for one image (returns what was found) or scope for many (waits for the job). mode 'add' keeps existing annotations, 'replace' overwrites them. Settings (model, conf, classMap...) can be overridden for this call.",
  {
    projectId: z.string(),
    imageId: z.string().optional(),
    scope: z.enum(["unannotated", "all"]).optional(),
    mode: z.enum(["add", "replace"]).default("add"),
    settings: z
      .object({
        provider: z.enum(["ultralytics", "http"]).optional(),
        model: z.string().optional(),
        conf: z.number().optional(),
        imgsz: z.number().optional(),
        classMap: z.record(z.string(), z.string()).optional(),
        createClasses: z.boolean().optional(),
      })
      .optional(),
  },
  async ({ projectId, imageId, scope, mode, settings }) => {
    if (imageId) {
      const r = await api("POST", `/projects/${projectId}/autolabel/image/${imageId}`, { mode, settings });
      return text({ found: r.found, added: r.added, unmapped: r.unmapped, ms: r.ms, annotations: r.image?.annotations.length });
    }
    const { job } = await api("POST", `/projects/${projectId}/autolabel/batch`, { scope: scope || "unannotated", mode, settings });
    const done = await waitJob(job, 60 * 60_000);
    return text({ state: done.state, done: done.done, total: done.total, result: done.result, errors: done.errors.slice(0, 20) });
  },
);

tool(
  server,
  "edit_image",
  "Rotate, flip, crop, resize or pad an image in place; annotations are moved with the pixels. ops run in order, e.g. [{op:'rotate',angle:90}], [{op:'crop',x,y,width,height}], [{op:'resize',width,height}], [{op:'flip',horizontal:true}], [{op:'pad',left,top,right,bottom}]. dryRun shows the result size and how many annotations survive.",
  {
    projectId: z.string(),
    imageId: z.string(),
    ops: z.array(z.record(z.string(), z.any())).min(1),
    dryRun: z.boolean().default(false),
    minVisibility: z.number().default(0.3),
  },
  async ({ projectId, imageId, ...body }) => {
    const r = await api("POST", `/projects/${projectId}/images/${imageId}/transform`, body);
    return text({ width: r.width, height: r.height, kept: r.kept, dropped: r.dropped, undoSteps: r.history });
  },
);

tool(
  server,
  "generate_version",
  "Build a dataset version: split (percent for images without a split), preprocessing (resize mode none|stretch|fit|fill|fit-inside, grayscale) and augmentation for training images (outputs per image, flipH, flipV, rotate90, rotation deg, crop %, brightness %, exposure %, saturation %, hue deg, blur px, noise %, grayscale %). Waits until done.",
  {
    projectId: z.string(),
    name: z.string().optional(),
    seed: z.number().optional(),
    split: z.object({ train: z.number(), valid: z.number(), test: z.number() }).optional(),
    statuses: z.array(z.string()).optional().describe("which images to include, default annotated + approved"),
    preprocessing: z.record(z.string(), z.any()).optional(),
    augmentation: z.record(z.string(), z.any()).optional(),
  },
  async ({ projectId, ...opts }) => {
    const { job } = await api("POST", `/projects/${projectId}/versions`, opts);
    const done = await waitJob(job, 60 * 60_000);
    return text({ state: done.state, message: done.message, result: done.result, errors: done.errors.slice(0, 20) });
  },
);

tool(
  server,
  "list_versions",
  "List generated dataset versions of a project.",
  { projectId: z.string() },
  async ({ projectId }) => text((await api("GET", `/projects/${projectId}/versions`)).versions),
);

tool(
  server,
  "export_version",
  "Write a dataset version to a folder on this computer in yolo, yolo-seg, coco, voc, folders (classification) or csv format.",
  {
    projectId: z.string(),
    versionId: z.string(),
    format: z.enum(["yolo", "yolo-seg", "coco", "voc", "folders", "csv"]).default("yolo"),
    dir: z.string().describe("absolute output folder (must be empty unless overwrite)"),
    overwrite: z.boolean().default(false),
  },
  async ({ projectId, versionId, ...body }) => text(await api("POST", `/projects/${projectId}/versions/${versionId}/export`, body)),
);

tool(
  server,
  "sync_drive",
  "Sync a project that is linked to a shared Google Drive folder (uploads local changes, downloads teammates' changes). Waits until done.",
  { projectId: z.string() },
  async ({ projectId }) => {
    const { job } = await api("POST", `/projects/${projectId}/drive/sync`);
    const done = await waitJob(job, 60 * 60_000);
    return text({ state: done.state, message: done.message, result: done.result, errors: done.errors.slice(0, 20) });
  },
);

await server.connect(new StdioServerTransport());
