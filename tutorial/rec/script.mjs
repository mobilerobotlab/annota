// The tutorial: scenes, narration and on-screen actions.
export const paths = {
  tut: "",
  python: process.env.PYTHON || "python",
  get labeled() { return `${this.tut}\\demo\\parking_lot`; },
  get photos() { return `${this.tut}\\demo\\new_photos`; },
  get model() { return `${this.tut}\\demo\\models\\parking.pt`; },
  get exportDir() { return `${this.tut}\\demo\\export`; },
};


// screen point of an image pixel in the editor
async function img(r, x, y) {
  const q = await r.js(`(() => { const i = document.querySelector('.ed-stage img'); const b = i.getBoundingClientRect(); return [b.left, b.top, b.width / i.width]; })()`);
  return { x: q[0] + x * q[2], y: q[1] + y * q[2] };
}
async function box(r, x1, y1, x2, y2) {
  await r.drag(await img(r, x1, y1), await img(r, x2, y2), { steps: 20 });
}

const chapter = (n, title, sub) => ({ step: `Part ${n}`, title, sub });

export const scenes = [
  {
    id: "s00_intro",
    async run(r) {
      await r.card(
        { logo: true, title: "Annota", sub: "Getting started with image annotation", foot: "Tutorial · version 0.1" },
        { fadeIn: 0, narration: ["Welcome to Annota, a desktop application for labeling images for computer vision."] , keepAfter: true },
      );
      await r.card(
        {
          title: "What you will learn",
          list: ["Create a project", "Import images and labels", "Draw and review annotations", "Edit images", "Label with AI", "Export a dataset"],
        },
        {
          fadeIn: 0.4,
          narration: [
            "In this tutorial, you will learn the complete workflow, step by step.",
            "You will create a project, import images, draw and review annotations, let an AI model do part of the work, and export a dataset that is ready for training.",
          ],
        },
      );
    },
  },
  {
    id: "s01_start",
    async run(r, p) {
      await r.card(chapter(1, "Install and first start", "Run Annota-Setup.exe, choose a folder and click Install."), {
        narration: [
          "To install Annota, run the setup file, choose an installation folder, and click Install.",
          "Then start Annota from the desktop shortcut or the Start menu. Everything runs on your own computer, so your images stay private.",
        ],
      });
      await r.say("The first time you start Annota, it asks for your name. Your name is saved with every change you make, which helps when you work in a team.", async () => {
        await r.spot({ sel: ".modal" }, { sec: 2.5 });
        await r.wait(1.2);
        await r.click({ field: "Name" });
        await r.type("Alex Morgan");
      });
      await r.say("The e-mail address is optional.", async () => {
        await r.to({ field: "E-mail (optional)" });
      });
      await r.say("To use AI auto-labeling later, enter the path to a Python interpreter that has the ultralytics package installed. You can also leave this empty and set it later.", async () => {
        await r.click({ field: "Python interpreter (optional)" });
        await r.type(p.python, { perChar: 3 });
      });
      await r.say("Click Save.", async () => {
        await r.click({ text: "Save" });
      });
    },
  },
  {
    id: "s02_project",
    async run(r) {
      await r.card(chapter(2, "Create a project", "A project holds one dataset: images, classes, annotations and versions."), {
        narration: ["Next, let's create a project. A project holds one dataset: its images, classes, annotations and versions."],
      });
      await r.say("This is the Projects page. Your projects appear here as cards. To start, click New project.", async () => {
        await r.spot({ text: "Projects", sel: ".page-head h1" }, { sec: 1.6 }).catch(() => {});
        await r.wait(1);
        await r.click({ text: "New project", nth: 0 });
      });
      await r.say("Give the project a name.", async () => {
        await r.click({ field: "Name" });
        await r.type("Parking Lot");
      });
      await r.say("Then choose the project type. Object detection uses bounding boxes. Instance segmentation uses polygons. Classification adds tags to the whole image.", async () => {
        await r.spot({ text: "Object detection Bounding boxes" }, { sec: 2.4 }).catch(() => {});
        await r.wait(2.2);
        await r.to({ text: "Instance segmentation Polygons and boxes" });
        await r.wait(1.2);
        await r.to({ text: "Classification Image-level tags" });
        await r.wait(0.8);
      });
      await r.say("For this tutorial, we choose object detection.", async () => {
        await r.click({ text: "Object detection Bounding boxes" });
      });
      await r.say("Now enter the classes: the kinds of objects you want to label, separated by commas.", async () => {
        await r.click({ field: "Classes" });
        await r.type("car, motorcycle");
      });
      await r.say("Click Create. The new project opens.", async () => {
        await r.click({ text: "Create" });
        await r.wait(1);
      });
    },
  },
  {
    id: "s03_menu",
    async run(r) {
      await r.still("s03_upload");
      await r.say("On the left is the project menu. Overview shows statistics. Upload adds images. Annotate is where you label them. Then come Classes, Auto-label, Versions, Team and Settings. We will look at each of them in this tutorial.", async () => {
        await r.spot({ sel: "nav.side" }, { sec: 1.2 });
        for (const [word, text] of [["Overview", "Overview"], ["Upload", "Upload"], ["Annotate", "Annotate"], ["Classes", "Classes"], ["Auto-label", "Auto-label"], ["Versions", "Versions"], ["Team", "Team"], ["Settings", "Settings"]]) {
          await r.at(word, { lead: 0.15 });
          const t = await r.find({ text, within: { sel: "nav.side" } });
          await r.moveTo(t.left + 40, t.y, { dur: 0.3 });
          await r.spot(t, { pad: 3 });
        }
        await r.wait(0.6);
        r.unspot();
      });
    },
  },
  {
    id: "s04_import",
    async run(r, p) {
      await r.card(chapter(3, "Import images", "Upload files, folders or ZIP archives. YOLO, COCO and Pascal VOC labels are read automatically."), {
        narration: ["Now let's add images. Annota can import plain images, or images that already have labels."],
      });
      await r.say("You can drag and drop images, folders or a ZIP archive onto this area, or use the Select files and Select folder buttons.", async () => {
        await r.spot({ sel: ".dropzone" }, { sec: 2.6 }).catch(() => r.wait(1));
        await r.at("Select");
        await r.to({ text: "Select files" });
        await r.at("folder");
        await r.to({ text: "Select folder" });
      });
      await r.say("Existing labels in YOLO, COCO or Pascal VOC format are recognised automatically, and their classes are added to the project.", async () => {
        await r.spot({ field: "Annotation format" }, { sec: 3 });
      });
      await r.say("To read a folder directly from your disk, click Import local folder.", async () => {
        await r.click({ text: "Import local folder" });
      });
      await r.still("s04_browser");
      await r.say("Type the folder path, or browse to it in the list. Here we use a small parking dataset that already has YOLO labels.", async () => {
        await r.click({ label: "Folder path" });
        await r.type(p.labeled, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
      });
      await r.say("Click Import.", async () => {
        await r.click({ text: "Import", within: { sel: ".modal" } });
      });
      await r.say("Annota copies the images into the project and reads their labels. The progress is shown here.", async () => {
        await r.wait(1);
        await r.spot({ sel: ".job-card" }, { sec: 3 }).catch(() => {});
      });
      await r.still("s04_done");
      await r.say("Eight images were imported, together with their boxes.");
      await r.say("Next, we add some new photos that have no labels yet. A batch name helps you remember where images came from.", async () => {
        await r.click({ field: "Batch name (optional)" });
        await r.type("New photos");
      });
      await r.say("Again, click Import local folder, choose the folder, and click Import.", async () => {
        await r.click({ text: "Import local folder" });
        await r.click({ label: "Folder path" });
        await r.type(p.photos, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
        await r.click({ text: "Import", within: { sel: ".modal" } });
        await r.wait(2);
      });
      await r.say("Six more images were added. The project now has fourteen images.");
    },
  },
  {
    id: "s05_overview",
    async run(r) {
      await r.say("Click Overview to see a summary of the project.", async () => {
        await r.click({ text: "Overview", within: { sel: "nav.side" } });
      });
      await r.still("s05_overview");
      await r.say("The Overview shows how many images you have, how many are annotated, and how many annotations each class has. It also shows how the images are split into training, validation and test sets.", async () => {
        await r.wait(0.5);
        await r.spot({ sel: ".stat-row" }, { sec: 3 }).catch(() => {});
        await r.at("split");
        await r.wait(2);
      });
    },
  },
  {
    id: "s06_list",
    async run(r) {
      await r.card(chapter(4, "Annotate", "Draw boxes, set classes and review images."), {
        narration: ["Now for the main part: labeling. Open the Annotate page."],
      });
      await r.say("The Annotate page lists every image in the project. Each image shows its status: unannotated, annotated, approved or rejected.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.at("status");
        await r.spot({ sel: ".status-pill", nth: 0 }, { sec: 2 });
      });
      await r.still("s06_list");
      await r.say("Use these tabs to show only images with a certain status, and the filters to choose a class or a split.", async () => {
        await r.spot({ sel: ".filters" }, { sec: 3.2 });
        await r.click({ text: "Unannotated", within: { sel: ".tabs" } });
        await r.wait(0.8);
        await r.click({ text: "All", within: { sel: ".tabs" } });
      });
      await r.say("You can also search by file name.", async () => {
        await r.click({ label: "Search" });
        await r.type("photo");
        await r.wait(1.2);
        await r.type("", { clear: true });
      });
      await r.say("To change many images at once, select them with the check box in the corner. You can then set their status, move them to another split, assign them to a team member, or delete them.", async () => {
        const t1 = await r.find({ sel: "a.tile", nth: 0 });
        await r.moveTo(t1.x, t1.y);
        await r.click({ label: "Select image", nth: 0 });
        await r.click({ label: "Select image", nth: 1 });
        await r.at("status", { nth: 0 });
        await r.spot({ sel: ".bulk-bar" }, { sec: 3.5 }).catch(() => {});
        await r.at("delete");
        await r.wait(0.8);
        await r.click({ text: "Clear" });
      });
    },
  },
  {
    id: "s07_editor",
    async run(r) {
      await r.say("Click an image to open it in the editor.", async () => {
        await r.scrollInto({ text: "photo_01.jpg" });
        await r.click({ text: "photo_01.jpg" });
        await r.wait(1);
      });
      await r.still("s07_editor");
      await r.say("The tools are at the top. The image is in the centre, and on the right you see the classes and the list of annotations.", async () => {
        await r.spot({ sel: ".ed-top" }, { sec: 1.6 });
        await r.at("centre");
        await r.spot({ sel: ".ed-canvas" }, { sec: 1.6, pad: -4 });
        await r.at("right");
        await r.spot({ sel: ".ed-side" }, { sec: 2.2, pad: -2 });
      });
      await r.say("To draw a bounding box, choose the Box tool, or press B. Then drag from one corner of the object to the opposite corner.", async () => {
        await r.click({ label: "Box tool" });
        await r.key("b");
        await r.at("drag");
        await box(r, 378, 352, 641, 718);
      });
      await r.say("The box gets the active class, car. Draw the box as tight as possible around the whole object.", async () => {
        await box(r, 682, 284, 907, 638);
        await r.spot({ sel: ".ann-list" }, { sec: 2 });
      });
      await r.say("To change the class of the selected box, press its number key. Press 2, and it becomes a motorcycle. Press 1 to make it a car again.", async () => {
        await r.at("2", { lead: 0.1 });
        await r.key("2");
        await r.at("1", { lead: 0.1 });
        await r.key("1");
      });
      await r.say("To move or resize a box, use the Select tool, or press V. Drag the box to move it, or drag a corner to resize it.", async () => {
        await r.key("v");
        await r.at("Drag");
        const c = await img(r, 794, 460);
        await r.drag(c, { x: c.x + 30, y: c.y + 6 }, { steps: 16 });
        await r.at("corner");
        const h = await img(r, 907 + 30, 638 + 6);
        await r.drag(h, { x: h.x + 8, y: h.y + 6 }, { steps: 14 });
      });
      await r.still("s07_moved");
      await r.say("Made a mistake? Press Control Z to undo, and Control Y to redo.", async () => {
        await r.at("Z", { lead: 0.1 });
        await r.key("z", ["control"]);
        await r.wait(0.3);
        await r.key("z", ["control"]);
        await r.at("Y", { lead: 0.1 });
        await r.key("y", ["control"]);
        await r.key("z", ["control"], { badge: false });
      });
      await r.say("To remove a box, select it and press Delete.", async () => {
        await r.key("b");
        await box(r, 60, 430, 300, 640);
        await r.wait(0.4);
        await r.key("Delete");
      });
      await r.say("Use the mouse wheel to zoom in on small objects. Hold the right mouse button, or the space bar, and drag to move around. Press F to fit the whole image again.", async () => {
        const p = await img(r, 520, 540);
        await r.wheel(p.x, p.y, 120, 4);
        await r.at("Hold");
        await r.drag(p, { x: p.x - 160, y: p.y - 60 }, { button: "right", steps: 24 });
        await r.at("F", { lead: 0.1 });
        await r.key("f");
      });
      await r.say("There is no Save button. Every change is saved automatically.");
    },
  },
  {
    id: "s08_review",
    async run(r) {
      await r.say("Images that were imported with labels already show their boxes. Let's go back to the list and open one of them.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.wait(0.6);
        await r.scrollInto({ text: "lot_01.jpg" });
        await r.click({ text: "lot_01.jpg" });
        await r.wait(1);
      });
      await r.still("s08_review");
      await r.say("Check every box. Fix boxes that are too loose, change wrong classes, and add any objects that were missed. Hover over a box to see it in the list.", async () => {
        const a = await r.find({ sel: ".ann-list .ann-row, .ann-list li, .ann-list > div > div", nth: 2 }).catch(() => null);
        if (a) await r.moveTo(a.x, a.y);
        await r.wait(1);
        const p = await img(r, 900, 500);
        await r.moveTo(p.x, p.y);
      });
      await r.say("When an image is correct, click Approve, or press Shift and Enter. Annota marks it as approved and opens the next image.", async () => {
        await r.spot({ text: "Approve", within: { sel: ".ed-side" } }, { sec: 2.4 });
        await r.at("Shift");
        await r.key("Enter", ["shift"]);
        await r.wait(0.6);
      });
      await r.say("Use Done, next, or the Enter key, for images you have labeled but not yet reviewed. Press D for the next image, and A for the previous one.", async () => {
        await r.spot({ text: "Done, next" }, { sec: 2.2 }).catch(() => {});
        await r.at("D", { lead: 0.1 });
        await r.key("d");
        await r.wait(0.6);
        await r.at("A", { lead: 0.1, nth: 1 });
        await r.key("a");
      });
    },
  },
  {
    id: "s09_imageedit",
    async run(r) {
      await r.card(chapter(5, "Edit images", "Rotate, flip, crop and resize. The annotations move with the image."), {
        narration: ["Sometimes an image itself needs fixing: it is rotated, or it has a border you want to remove."],
      });
      await r.say("Open the Edit image panel on the right. You can rotate the image, flip it, crop it or resize it.", async () => {
        await r.click({ text: "Edit image" });
        await r.spot({ sel: ".ed-side .section-toggle + *" }, { sec: 2.5 }).catch(() => {});
      });
      await r.still("s09_tools");
      await r.say("When you rotate the image, the boxes are rotated with it, so your labels stay correct.", async () => {
        await r.click({ label: "Rotate right" });
        await r.wait(1.5);
      });
      await r.say("If you change your mind, click Undo image edit. The image and its boxes go back to how they were.", async () => {
        await r.scrollInto({ text: "Undo image edit" });
        await r.click({ text: "Undo image edit" });
        await r.wait(1);
      });
    },
  },
  {
    id: "s10_classes",
    async run(r) {
      await r.say("Classes are managed on the Classes page.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.click({ text: "Classes", within: { sel: "nav.side" } });
      });
      await r.still("s10_classes");
      await r.say("Here you can add new classes, rename them, and change their colours. The number key of each class is shown on the left, and the usage column shows how many annotations use it.", async () => {
        await r.click({ label: "New classes" });
        await r.type("truck");
        await r.key("Enter", [], { badge: false });
        await r.wait(0.8);
        await r.at("rename");
        await r.spot({ sel: "table" }, { sec: 4 }).catch(() => {});
      });
      await r.say("When you delete a class that is in use, Annota asks whether to move its annotations into another class.", async () => {
        await r.wait(1.5);
      });
    },
  },
  {
    id: "s11_autolabel",
    async run(r, p) {
      await r.card(chapter(6, "Label with AI", "Let a YOLO model draw the first boxes, then review them."), {
        narration: ["Drawing every box by hand takes time. Annota can let an AI model do the first pass for you."],
      });
      await r.say("Open the Auto-label page. Annota can use an Ultralytics YOLO model on your own computer, or send images to an HTTP inference server.", async () => {
        await r.click({ text: "Auto-label", within: { sel: "nav.side" } });
        await r.at("Ultralytics");
        await r.spot({ field: "Provider" }, { sec: 3 });
      });
      await r.still("s11_autolabel");
      await r.say("Enter the model file. You can use a model you trained yourself, like this parking model, or a standard model name such as yolo11n.pt.", async () => {
        await r.click({ field: "Model" });
        await r.type(p.model, { perChar: 3, clear: true });
      });
      await r.say("The confidence threshold controls how sure the model must be before it adds a box.", async () => {
        await r.spot({ sel: "input[type=range]", nth: 0 }, { sec: 2.6 });
      });
      await r.say("Click Load model classes. Annota reads the classes the model knows, and maps each one to the project class with the same name. You can change the mapping, or ignore classes you don't need.", async () => {
        await r.click({ text: "Load model classes" });
        await r.find({ sel: ".map-row" }, 60);
        await r.at("maps");
        await r.spot({ sel: ".map-list" }, { sec: 4 });
      });
      await r.say("Click Save settings.", async () => {
        await r.click({ text: "Save settings" });
      });
    },
  },
  {
    id: "s12_autolabel_editor",
    async run(r) {
      await r.say("Now go back to the photo we labeled by hand. Two cars are still missing.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.scrollInto({ text: "photo_01.jpg" });
        await r.click({ text: "photo_01.jpg" });
        await r.wait(0.8);
      });
      await r.say("Press G, or click Auto-label. The model looks at the image and adds the boxes you have not drawn yet. Your own boxes are kept.", async () => {
        await r.at("G", { lead: 0.1 });
        await r.key("g");
        await r.waitJs(`document.querySelector(".ann-list h4")?.textContent.includes("(4)")`, 60);
        await r.wait(1);
      });
      await r.still("s12_after_g");
      await r.say("The model found the two remaining cars. The taxi on the road is not parked, so we leave it out. Always review what the model adds before you accept the image.", async () => {
        await r.wait(2);
        const p = await img(r, 1100, 440);
        await r.moveTo(p.x, p.y);
        await r.wait(1);
      });
      await r.say("The image is done. Press Enter to mark it as annotated and move on.", async () => {
        await r.at("Enter", { lead: 0.1 });
        await r.key("Enter");
        await r.wait(0.6);
      });
    },
  },
  {
    id: "s13_batch",
    async run(r) {
      await r.say("To label many images at once, use Batch labeling on the Auto-label page.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.click({ text: "Auto-label", within: { sel: "nav.side" } });
        await r.scrollInto({ text: "Batch labeling" });
        await r.spot({ text: "Batch labeling" }, { sec: 1.5 }).catch(() => {});
      });
      await r.say("Choose which images to label, and keep the mode Keep existing, add new, so that boxes you drew are never removed. Then click Start.", async () => {
        await r.spot({ sel: ".card:last-of-type .row.wrap" }, { sec: 3 }).catch(() => {});
        await r.at("Start");
        await r.click({ text: "Start" });
      });
      await r.say("The job runs in the background. You can keep working while it runs.", async () => {
        await r.spot({ sel: ".job-card" }, { sec: 3 }).catch(() => {});
        await r.find({ sel: ".job-card.done" }, 120);
      });
      await r.say("All new photos now have boxes. Their status is annotated, ready for you to review.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.click({ text: "Annotated", within: { sel: ".tabs" } });
        await r.wait(1.5);
        await r.click({ text: "All", within: { sel: ".tabs" } });
      });
    },
  },
  {
    id: "s14_versions",
    async run(r, p) {
      await r.card(chapter(7, "Create and export a dataset", "Freeze a version with a split, preprocessing and augmentation, then export it."), {
        narration: ["When the labeling is finished, create a dataset version. A version is a snapshot of the dataset that does not change, so your training results stay reproducible."],
      });
      await r.say("Open the Versions page. First, choose which images to include. Usually these are the annotated and the approved images.", async () => {
        await r.click({ text: "Versions", within: { sel: "nav.side" } });
        await r.at("include");
        await r.spot({ field: "Include status" }, { sec: 3 }).catch(() => r.spot({ text: "Source and split" }, { sec: 3 }));
      });
      await r.still("s14_versions");
      await r.say("Set the split. Images that already belong to a split keep it. The others are divided into training, validation and test sets by these percentages.", async () => {
        await r.spot({ field: "Train %" }, { sec: 3 }).catch(() => {});
      });
      await r.say("Under Preprocessing, choose how images are resized. Fit with padding keeps the aspect ratio, which works well for YOLO models.", async () => {
        await r.choose({ field: "Resize" }, "Fit with padding (letterbox)");
      });
      await r.say("Augmentation creates extra, slightly changed copies of the training images, which helps the model generalise. Here we create three outputs per image, with horizontal flips and brightness changes.", async () => {
        await r.scrollInto({ text: "Augmentation (training set)" });
        await r.slide({ sel: ".version-form input[type=range]", nth: 0 }, 3);
        await r.at("flips");
        await r.click({ text: "Horizontal flip" });
        await r.at("brightness");
        await r.slide({ label: "Brightness ±" }, 20);
      });
      await r.say("Click Generate.", async () => {
        await r.scrollInto({ text: "Generate" });
        await r.click({ text: "Generate" });
      });
      await r.say("The new version appears in the list, with the number of images in each split.", async () => {
        await r.find({ sel: ".card.version" }, 120);
        await r.scrollInto({ sel: ".card.version" });
        await r.spot({ sel: ".card.version" }, { sec: 3 });
      });
      await r.still("s14_version_done");
      await r.say("Click Export. Choose a format: YOLO, YOLO segmentation, COCO, Pascal VOC, or CSV. Then download a ZIP file, or write the dataset straight to a folder.", async () => {
        await r.click({ text: "Export", within: { sel: ".card.version" } });
        await r.wait(0.5);
        await r.at("download");
        await r.spot({ text: "Download ZIP" }, { sec: 1.8 }).catch(() => {});
        await r.at("folder");
        await r.click({ text: "Export to folder" });
      });
      await r.still("s14_export");
      await r.say("Pick the target folder and click Export.", async () => {
        await r.click({ label: "Folder path" });
        await r.type(p.exportDir, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
        const btns = await r.js(`[...document.querySelectorAll('.modal button.primary')].map(b => b.innerText.trim())`);
        await r.click({ sel: ".modal button.primary", nth: Math.max(0, btns.length - 1) });
        await r.wait(2);
      });
      await r.say("The dataset is ready for training, with images, labels and a data.yaml file.", async () => {
        await r.wait(1.5);
        await r.click({ label: "Close", within: { sel: ".modal" } });
      });
    },
  },
  {
    id: "s15_team",
    async run(r) {
      await r.card(chapter(8, "Work as a team", "Share a project through Google Drive and assign images."), {
        narration: ["Annota also supports teamwork through Google Drive."],
      });
      await r.say("On the Team page, connect your Google account once. Then share the project to a Google Drive folder. Annota keeps images, annotations and classes in sync between all members.", async () => {
        await r.click({ text: "Team", within: { sel: "nav.side" } });
        await r.wait(1);
        await r.spot({ text: "Google account" }, { sec: 2.5 }).catch(() => {});
        await r.at("share");
        await r.spot({ text: "Share project" }, { sec: 2.5 }).catch(() => {});
      });
      await r.still("s15_team");
      await r.say("Teammates join with the folder link, using Join team project on the Projects page. You can invite members by e-mail, give them a role, and assign images to them.", async () => {
        await r.wait(2);
      });
    },
  },
  {
    id: "s16_settings",
    async run(r) {
      await r.say("In Settings, you can rename the project, add a description, or delete the project.", async () => {
        await r.click({ text: "Settings", within: { sel: "nav.side" } });
        await r.click({ field: "Description" });
        await r.type("Parked cars and motorcycles.");
      });
      await r.say("Finally, Annota has a light and a dark theme. Click the moon icon at the top to switch. Your choice is remembered the next time you open Annota.", async () => {
        await r.at("moon");
        await r.click({ label: "Switch to dark mode" });
        await r.wait(0.8);
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.wait(0.6);
        await r.scrollInto({ text: "photo_01.jpg" });
        await r.click({ text: "photo_01.jpg" });
        await r.wait(1.5);
      });
      await r.still("s16_dark");
    },
  },
  {
    id: "s17_outro",
    async run(r) {
      await r.card(
        {
          title: "Keyboard shortcuts",
          keys: [["B", "Box tool"], ["V", "Select tool"], ["P", "Polygon tool"], ["1–9", "Set class"], ["G", "Auto-label"], ["Del", "Delete box"],
            ["Enter", "Done, next"], ["Shift+Enter", "Approve"], ["A / D", "Previous / next"], ["Ctrl+Z", "Undo"], ["Ctrl+Y", "Redo"], ["F", "Fit image"]],
        },
        { fadeIn: 0.6, narration: ["Here are the most useful keyboard shortcuts. Learning them makes labeling much faster."], keepAfter: true },
      );
      await r.card(
        { logo: true, title: "You're ready to start", sub: "Create a project, import your images, and build your first dataset with Annota." },
        {
          fadeIn: 0.6,
          narration: [
            "That's the complete workflow: create a project, import images, label and review them, let the AI help, and export your dataset.",
            "You are ready to build your own dataset with Annota. Thank you for watching.",
          ],
          fadeOut: 1.2,
        },
      );
    },
  },
];
