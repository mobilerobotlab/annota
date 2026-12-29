// Tutorial 2: instance segmentation (polygons). Record: electron tutorial/rec/main.mjs --script=seg
export const paths = {
  tut: "",
  python: process.env.PYTHON || "python",
  get photos() { return `${this.tut}\\demo\\seg_photos`; },
  get model() { return `${this.tut}\\demo\\models\\yolo11x-obb.pt`; },
  get exportDir() { return `${this.tut}\\demo\\export`; },
};

// screen point of an image pixel in the editor
async function img(r, x, y) {
  const q = await r.js(`(() => { const i = document.querySelector('.ed-stage img'); const b = i.getBoundingClientRect(); return [b.left, b.top, b.width / i.width]; })()`);
  return { x: q[0] + x * q[2], y: q[1] + y * q[2] };
}
// click polygon points (image pixels)
async function points(r, pts, { dur = 0.22 } = {}) {
  for (const [x, y] of pts) await r.click(await img(r, x, y), { dur, after: 3 });
}
const annCount = (n, op = ">=") => `(() => { const m = (document.querySelector(".ann-list h4")?.textContent || "").match(/\\((\\d+)\\)/); return m && Number(m[1]) ${op} ${n}; })()`;
const chapter = (n, title, sub) => ({ step: `Part ${n}`, title, sub });

// outlines in lot_01.jpg (1200x800)
const CAR_A = [[283, 188], [330, 152], [430, 147], [482, 174], [496, 250], [498, 420], [498, 585], [470, 606], [310, 609], [278, 585], [272, 420], [270, 260]];
const CAR_B = [[893, 145], [930, 96], [1050, 88], [1105, 110], [1125, 220], [1138, 400], [1166, 566], [1100, 579], [960, 579], [915, 545], [905, 400], [895, 250]];
const CAR_C = [[0, 130], [60, 121], [150, 128], [186, 160], [196, 250], [190, 420], [176, 540], [150, 576], [60, 586], [0, 579]];

export const scenes = [
  {
    id: "setup",
    hidden: true,
    async run(r, p) {
      await r.click({ field: "Name" });
      await r.type("Alex Morgan");
      await r.click({ field: "Python interpreter (optional)" });
      await r.type(p.python);
      await r.click({ text: "Save" });
    },
  },
  {
    id: "s00_intro",
    async run(r) {
      await r.card(
        { logo: true, title: "Instance segmentation", sub: "Outline every object with a polygon", foot: "Annota tutorial · part 2" },
        { fadeIn: 0, narration: ["Welcome to this Annota tutorial on instance segmentation."], keepAfter: true },
      );
      await r.card(
        { title: "What you will learn", list: ["Create a segmentation project", "Draw polygons", "Edit points", "Label with an AI model", "Export YOLO segmentation"] },
        {
          fadeIn: 0.4,
          narration: [
            "In object detection, you draw a box around each object. In instance segmentation, you trace the outline of every object with a polygon, so the model learns the shape of each object, not only where it is.",
            "You will create a segmentation project, draw and edit polygons, let an AI model draw them for you, and export a dataset for training.",
          ],
        },
      );
    },
  },
  {
    id: "s01_project",
    async run(r) {
      await r.card(chapter(1, "Create a segmentation project", "Polygons and boxes, one project per dataset."), {
        narration: ["First, let's create a segmentation project."],
      });
      await r.say("On the Projects page, click New project, and give it a name.", async () => {
        await r.click({ text: "New project", nth: 0 });
        await r.click({ field: "Name" });
        await r.type("Parking Segmentation");
      });
      await r.say("Choose Instance segmentation. In this project type, you can draw polygons, and boxes as well.", async () => {
        await r.click({ text: "Instance segmentation Polygons and boxes" });
        await r.wait(0.6);
      });
      await r.say("Enter the classes, separated by commas, and click Create.", async () => {
        await r.click({ field: "Classes" });
        await r.type("car, motorcycle");
        await r.click({ text: "Create" });
        await r.wait(0.8);
      });
    },
  },
  {
    id: "s02_import",
    async run(r, p) {
      await r.say("The project opens on the Upload page. Polygon labels in YOLO segmentation or COCO format are imported together with the images. Our photos have no labels yet.", async () => {
        await r.spot({ field: "Annotation format" }, { sec: 3 });
      });
      await r.say("Click Import local folder, choose the folder, and click Import.", async () => {
        await r.click({ text: "Import local folder" });
        await r.click({ label: "Folder path" });
        await r.type(p.photos, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
        await r.click({ text: "Import", within: { sel: ".modal" } });
        await r.wait(2);
      });
      await r.say("Eight parking photos were added.");
    },
  },
  {
    id: "s03_draw",
    async run(r) {
      await r.card(chapter(2, "Draw polygons", "Click along the outline. Close the shape on the first point or with Enter."), {
        narration: ["Now let's draw polygons."],
      });
      await r.say("Open the Annotate page, and click the first photo.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.click({ text: "lot_01.jpg" });
        await r.wait(1);
      });
      await r.say("Choose the Polygon tool, or press P.", async () => {
        await r.click({ label: "Polygon tool" });
        await r.key("p");
      });
      await r.say("Click along the outline of the car. Every click adds a point. You don't need many points: place one wherever the outline changes direction.", async () => {
        await r.wait(0.8);
        await points(r, CAR_A);
      });
      await r.say("To close the polygon, click the first point again.", async () => {
        await r.at("first");
        await points(r, [CAR_A[0]], { dur: 0.4 });
      });
      await r.still("seg_first");
      await r.say("The polygon gets the active class, car, and appears in the annotation list on the right.", async () => {
        await r.spot({ sel: ".ann-list" }, { sec: 2.6 });
      });
      await r.say("Draw the next car the same way. This time, press Enter to close the polygon.", async () => {
        await points(r, CAR_B);
        await r.at("Enter", { lead: 0.1 });
        await r.key("Enter");
      });
      await r.say("If you put a point in the wrong place while drawing, press Backspace to remove the last point.", async () => {
        await points(r, CAR_C.slice(0, 4));
        await points(r, [[300, 330]]);
        await r.at("Backspace", { lead: 0.1 });
        await r.key("Backspace");
      });
      await r.say("Then carry on. Points at the edge of the image are kept inside it.", async () => {
        await points(r, CAR_C.slice(4));
        await r.key("Enter");
      });
      await r.say("Press Escape to cancel a polygon you have started.", async () => {
        await points(r, [[640, 300], [760, 280], [720, 420]]);
        await r.at("Escape", { lead: 0.1 });
        await r.key("Escape");
      });
    },
  },
  {
    id: "s04_edit",
    async run(r) {
      await r.say("Look closely at the second car. One corner is outside the car. To fix it, switch to the Select tool with V, and click the polygon.", async () => {
        const p = await img(r, 1166, 566);
        await r.moveTo(p.x, p.y, { dur: 0.6 });
        await r.wait(1.2);
        await r.at("V", { lead: 0.1 });
        await r.key("v");
        await r.click(await img(r, 1020, 330));
      });
      await r.say("Drag a point to move it.", async () => {
        await r.drag(await img(r, 1166, 566), await img(r, 1142, 546), { steps: 18 });
      });
      await r.still("seg_fixed");
      await r.say("Double-click an edge to add a point there. Double-click a point to remove it.", async () => {
        const e = await img(r, 1140, 473);
        await r.click(e, { double: true });
        await r.wait(0.8);
        await r.at("remove");
        await r.click(e, { double: true });
      });
      await r.say("As with boxes, the number keys change the class of the selected polygon, and Delete removes it.", async () => {
        await r.spot({ sel: ".ann-list" }, { sec: 2.5 });
      });
      await r.say("Press H to hide the annotations and check the image underneath. Press H again to show them.", async () => {
        await r.at("H", { lead: 0.1 });
        await r.key("h");
        await r.wait(1.2);
        await r.key("h");
      });
      await r.say("The image is done. Press Enter to mark it as annotated.", async () => {
        await r.at("Enter", { lead: 0.1 });
        await r.key("Enter");
        await r.wait(0.5);
      });
    },
  },
  {
    id: "s05_model",
    async run(r, p) {
      await r.card(chapter(3, "Label with AI", "Segmentation and oriented-box models draw polygons for you."), {
        narration: ["Tracing outlines takes even longer than drawing boxes, so let an AI model do the first pass."],
      });
      await r.say("Open the Auto-label page. Annota works with YOLO segmentation models, such as yolo11n-seg: their masks become polygons. It also works with oriented-box models, which draw a tight, rotated outline around each object.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.click({ text: "Auto-label", within: { sel: "nav.side" } });
        await r.at("oriented");
        await r.spot({ field: "Model" }, { sec: 2.5 });
      });
      await r.say("Our drone photos are taken from above, so we use an oriented-box model trained on aerial images.", async () => {
        await r.click({ field: "Model" });
        await r.type(p.model, { perChar: 3, clear: true });
      });
      await r.say("Click Load model classes. This model knows fifteen classes, such as plane, ship and small vehicle.", async () => {
        await r.click({ text: "Load model classes" });
        await r.find({ sel: ".map-row" }, 120);
        await r.spot({ sel: ".map-list" }, { sec: 2.5 });
      });
      await r.say("Map small vehicle and large vehicle to car. Every other class is ignored.", async () => {
        await r.scrollInto({ label: "Project class for large vehicle" });
        await r.choose({ label: "Project class for large vehicle" }, "car");
        await r.choose({ label: "Project class for small vehicle" }, "car");
      });
      await r.say("Click Save settings.", async () => {
        await r.click({ text: "Save settings" });
      });
    },
  },
  {
    id: "s06_ai",
    async run(r) {
      await r.say("Now open one of the drone photos, and press G.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.scrollInto({ text: "lot_06.jpg" });
        await r.click({ text: "lot_06.jpg" });
        await r.wait(0.8);
        await r.at("G", { lead: 0.1 });
        await r.key("g");
      });
      await r.say("The model outlines every car in a few seconds.", async () => {
        await r.waitJs(annCount(10), 120);
        await r.wait(1);
      });
      await r.still("seg_ai");
      await r.say("Always review the result. Zoom in with the mouse wheel, and fix any points with the Select tool. Press F to see the whole image again.", async () => {
        const c = await img(r, 430, 170);
        await r.wheel(c.x, c.y, 120, 4);
        await r.wait(1.5);
        await r.at("F", { lead: 0.1 });
        await r.key("f");
      });
      await r.say("Press Enter when the image is correct.", async () => {
        await r.key("Enter");
        await r.wait(0.5);
      });
      await r.say("To label the remaining photos, open the Auto-label page, and start Batch labeling.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.click({ text: "Auto-label", within: { sel: "nav.side" } });
        await r.scrollInto({ text: "Batch labeling" });
        await r.click({ text: "Start" });
      });
      await r.say("The job runs in the background. When it is done, the photos have polygons, ready for review.", async () => {
        await r.find({ sel: ".job-card.done" }, 240);
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.wait(1.5);
      });
    },
  },
  {
    id: "s07_export",
    async run(r, p) {
      await r.card(chapter(4, "Export for training", "YOLO segmentation and COCO keep the polygons."), {
        narration: ["Finally, export the dataset."],
      });
      await r.say("On the Versions page, check the split and the options, and click Generate.", async () => {
        await r.click({ text: "Versions", within: { sel: "nav.side" } });
        await r.wait(1);
        await r.scrollInto({ text: "Generate" });
        await r.click({ text: "Generate" });
        await r.find({ sel: ".card.version" }, 120);
      });
      await r.say("Click Export, and choose YOLO segmentation. Each label line holds the class and the points of one polygon: the format that Ultralytics segmentation models train on. COCO JSON keeps the polygons too.", async () => {
        await r.scrollInto({ sel: ".card.version" });
        await r.click({ text: "Export", within: { sel: ".card.version" } });
        await r.wait(0.5);
        await r.choose({ sel: ".modal select" }, "YOLO segmentation (txt, polygons)");
      });
      await r.say("Click Export to folder, pick the folder, and click Export.", async () => {
        await r.click({ text: "Export to folder" });
        await r.click({ label: "Folder path" });
        await r.type(p.exportDir, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
        const btns = await r.js(`[...document.querySelectorAll('.modal button.primary')].map(b => b.innerText.trim())`);
        await r.click({ sel: ".modal button.primary", nth: Math.max(0, btns.length - 1) });
        await r.wait(2);
      });
      await r.say("The segmentation dataset is ready for training.", async () => {
        await r.wait(1);
        await r.click({ label: "Close", within: { sel: ".modal" } });
      });
    },
  },
  {
    id: "s08_outro",
    async run(r) {
      await r.card(
        {
          title: "Polygon shortcuts",
          keys: [["P", "Polygon tool"], ["Click", "Add a point"], ["Enter", "Close polygon"], ["Backspace", "Remove last point"], ["Esc", "Cancel polygon"], ["V", "Select tool"],
            ["Dbl-click", "Add / remove point"], ["1–9", "Set class"], ["G", "Auto-label"], ["H", "Hide annotations"], ["Ctrl+Z", "Undo"], ["F", "Fit image"]],
        },
        { fadeIn: 0.6, narration: ["Here are the shortcuts for working with polygons."], keepAfter: true },
      );
      await r.card(
        { logo: true, title: "You're ready to segment", sub: "Trace outlines, let the AI help, and export polygons for training." },
        {
          fadeIn: 0.6,
          narration: [
            "That's instance segmentation in Annota: draw polygons, fix their points, let an AI model help, and export the dataset.",
            "Thank you for watching.",
          ],
          fadeOut: 1.2,
        },
      );
    },
  },
];
