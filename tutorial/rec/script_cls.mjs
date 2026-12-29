// Tutorial 3: image classification. Record: electron tutorial/rec/main.mjs --script=cls
export const paths = {
  tut: "",
  get sorted() { return `${this.tut}\\demo\\cls_sorted`; },
  get fresh() { return `${this.tut}\\demo\\cls_new`; },
  get exportDir() { return `${this.tut}\\demo\\export`; },
};

// the right tag for each new photo: 1 = cars, 2 = motorcycles
const TAG = { "img_01.jpg": "1", "img_02.jpg": "2", "img_03.jpg": "1", "img_04.jpg": "2", "img_05.jpg": "1", "img_06.jpg": "2", "img_07.jpg": "1" };
const current = (r) => r.js(`document.querySelector(".ed-name")?.textContent.trim()`);
// Enter, then wait until the next photo is open and loaded
async function next(r, prev) {
  await r.key("Enter");
  await r.waitJs(`(() => { const n = document.querySelector(".ed-name")?.textContent.trim(); const i = document.querySelector(".ed-stage img");
    return n !== ${JSON.stringify(prev)} && i && i.complete && i.naturalWidth > 0; })()`, 20).catch(() => {});
}
async function tagCurrent(r, { badge = true } = {}) {
  const name = await current(r);
  const k = TAG[name];
  if (!k) throw new Error(`no tag for ${name}`);
  await r.wait(0.5);
  await r.key(k, [], { badge });
  await r.wait(0.4);
  await next(r, name);
  await r.wait(0.3);
}
const chapter = (n, title, sub) => ({ step: `Part ${n}`, title, sub });

export const scenes = [
  {
    id: "setup",
    hidden: true,
    async run(r) {
      await r.click({ field: "Name" });
      await r.type("Alex Morgan");
      await r.click({ text: "Save" });
    },
  },
  {
    id: "s00_intro",
    async run(r) {
      await r.card(
        { logo: true, title: "Image classification", sub: "One tag for the whole image", foot: "Annota tutorial · part 3" },
        { fadeIn: 0, narration: ["Welcome to this Annota tutorial on image classification."], keepAfter: true },
      );
      await r.card(
        { title: "What you will learn", list: ["Create a classification project", "Import class folders", "Tag images with the keyboard", "Filter and review", "Export a folder per class", "Multi-label projects"] },
        {
          fadeIn: 0.4,
          narration: [
            "In classification, you don't draw anything. You give each whole image a tag that says what the picture shows.",
            "In this example, we sort parking photos into two classes: cars and motorcycles.",
          ],
        },
      );
    },
  },
  {
    id: "s01_project",
    async run(r) {
      await r.card(chapter(1, "Create a classification project", "Single-label or multi-label."), {
        narration: ["First, create a classification project."],
      });
      await r.say("Click New project, and give it a name.", async () => {
        await r.click({ text: "New project", nth: 0 });
        await r.click({ field: "Name" });
        await r.type("Parking Type");
      });
      await r.say("Choose Classification.", async () => {
        await r.click({ text: "Classification Image-level tags" });
      });
      await r.say("Classification projects have one extra option: Multi-label. Leave it off when every image belongs to exactly one class. We will come back to it at the end.", async () => {
        await r.spot({ text: "Multi-label (several classes per image)" }, { sec: 3.5 });
      });
      await r.say("You can type the classes here. This time we leave them empty, because Annota will take them from our folder names. Click Create.", async () => {
        await r.to({ field: "Classes" });
        await r.wait(1.5);
        await r.at("Create");
        await r.click({ text: "Create" });
        await r.wait(0.8);
      });
    },
  },
  {
    id: "s02_import",
    async run(r, p) {
      await r.card(chapter(2, "Import class folders", "One folder per class: the folder name becomes the tag."), {
        narration: ["A common way to store a classification dataset is one folder per class."],
      });
      await r.say("In a classification project, the Automatic format reads class folders. Click Import local folder, and open the dataset folder.", async () => {
        await r.spot({ field: "Annotation format" }, { sec: 2.5 });
        await r.at("Import");
        await r.click({ text: "Import local folder" });
        await r.click({ label: "Folder path" });
        await r.type(p.sorted, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
      });
      await r.still("cls_folders");
      await r.say("It holds two folders: cars, with photos of parked cars, and motorcycles, with photos of parked motorcycles. Click Import.", async () => {
        await r.spot({ sel: ".modal" }, { sec: 3 }).catch(() => {});
        await r.at("Import", { nth: 0 });
        await r.click({ text: "Import", within: { sel: ".modal" } });
        await r.wait(2);
      });
      await r.say("Eight images were imported. Each one is tagged with its folder name, and the classes cars and motorcycles were created.");
      await r.say("Now add some new photos that have no tags yet. Give the batch a name, import the folder, and click Import.", async () => {
        await r.click({ field: "Batch name (optional)" });
        await r.type("New photos");
        await r.click({ text: "Import local folder" });
        await r.click({ label: "Folder path" });
        await r.type(p.fresh, { perChar: 3, clear: true });
        await r.click({ text: "Open" });
        await r.click({ text: "Import", within: { sel: ".modal" } });
        await r.wait(2);
      });
      await r.say("Seven new photos were added.");
    },
  },
  {
    id: "s03_tag",
    async run(r) {
      await r.card(chapter(3, "Tag images", "Look, press a number, press Enter."), {
        narration: ["Now let's tag the new photos."],
      });
      await r.say("Open the Annotate page. Every tile shows its tag. Click Unannotated to see only the photos without a tag, and open the first one.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.at("tag");
        await r.spot({ sel: ".tile-classes", nth: 0 }, { sec: 1.8 }).catch(() => {});
        await r.at("Unannotated");
        await r.click({ text: "Unannotated", within: { sel: ".tabs" } });
        await r.wait(0.6);
        await r.click({ sel: "a.tile", nth: 0 });
        await r.wait(1);
      });
      await r.still("cls_editor");
      await r.say("On the right, you see the tags. In a single-label project, each image gets exactly one.", async () => {
        await r.spot({ sel: ".ed-side section:nth-of-type(2)" }, { sec: 2.8 }).catch(() => r.spot({ sel: ".ed-side" }, { sec: 2.8 }));
      });
      await r.say("This photo shows parked cars. Click the tag, or press its number key: 1 for cars, 2 for motorcycles.", async () => {
        await r.at("1", { lead: 0.1 });
        await r.key(TAG[await current(r)]);
      });
      await r.say("Then press Enter. The photo is marked as annotated, and the next one opens.", async () => {
        await r.at("Enter", { lead: 0.1 });
        await next(r, await current(r));
        await r.wait(0.3);
      });
      await r.say("With the keyboard, you can tag hundreds of images quickly. Look at the photo, press a number, and press Enter.", async () => {
        for (let i = 0; i < 3; i++) await tagCurrent(r);
      });
      await r.say("If you pick the wrong tag, just press the right number before you press Enter.", async () => {
        const name = await current(r);
        const k = TAG[name];
        await r.wait(0.5);
        await r.key(k === "1" ? "2" : "1");
        await r.wait(0.9);
        await r.at("right", { lead: 0.1 });
        await r.key(k);
        await r.wait(0.4);
        await next(r, name);
        await r.wait(0.3);
        await tagCurrent(r);
      });
      await r.say("This last photo shows cars and motorcycles. In a single-label project, choose the main subject: here, cars.", async () => {
        await r.wait(1.5);
        await r.at("cars", { nth: 1 });
        await tagCurrent(r);
      });
    },
  },
  {
    id: "s04_review",
    async run(r) {
      await r.say("Back in the list, every photo has a tag. Use the class filter to show one class at a time, and check that no photo is in the wrong class.", async () => {
        await r.click({ label: "Back to the image list" });
        await r.click({ text: "All", within: { sel: ".tabs" } });
        await r.wait(0.8);
        await r.at("filter");
        await r.choose({ label: "Class filter" }, "motorcycles");
        await r.wait(1.5);
      });
      await r.still("cls_filter");
      await r.say("The Overview page shows how many images each class has. Try to keep the classes balanced.", async () => {
        await r.choose({ label: "Class filter" }, "Any class");
        await r.click({ text: "Overview", within: { sel: "nav.side" } });
        await r.wait(0.6);
        await r.spot({ sel: "table" }, { sec: 3 }).catch(() => {});
      });
    },
  },
  {
    id: "s05_export",
    async run(r, p) {
      await r.card(chapter(4, "Export", "A folder per class, ready for training."), {
        narration: ["When the tags are done, create a version and export it."],
      });
      await r.say("On the Versions page, click Generate.", async () => {
        await r.click({ text: "Versions", within: { sel: "nav.side" } });
        await r.wait(1);
        await r.scrollInto({ text: "Generate" });
        await r.click({ text: "Generate" });
        await r.find({ sel: ".card.version" }, 120);
      });
      await r.say("Click Export. Folder per class writes train, valid and test folders, with one sub-folder for each class: the layout that Ultralytics classification models, and most other frameworks, expect. CSV is available too.", async () => {
        await r.scrollInto({ sel: ".card.version" });
        await r.click({ text: "Export", within: { sel: ".card.version" } });
        await r.wait(0.6);
        await r.spot({ sel: ".modal select" }, { sec: 3 });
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
      await r.say("The classification dataset is ready for training.", async () => {
        await r.wait(1);
        await r.click({ label: "Close", within: { sel: ".modal" } });
      });
    },
  },
  {
    id: "s06_multi",
    async run(r) {
      await r.card(chapter(5, "Multi-label projects", "Several tags per image."), {
        narration: ["Some images show several things at once."],
      });
      await r.say("If an image can have more than one tag, turn on Multi-label in Settings.", async () => {
        await r.click({ text: "Settings", within: { sel: "nav.side" } });
        await r.wait(0.5);
        await r.click({ text: "Multi-label (several classes per image)" });
        await r.wait(0.8);
      });
      await r.say("Now the editor shows check boxes instead of round buttons, so you can choose several tags. Let's open the photo with cars and motorcycles again.", async () => {
        await r.click({ text: "Annotate", within: { sel: "nav.side" } });
        await r.scrollInto({ text: "img_07.jpg" });
        await r.click({ text: "img_07.jpg" });
        await r.wait(1);
        await r.spot({ sel: ".ed-side section:nth-of-type(2)" }, { sec: 2.5 }).catch(() => {});
      });
      await r.still("cls_multi");
      await r.say("Press 2 to add motorcycles. The photo now has both tags. Press a number again to remove its tag.", async () => {
        await r.at("2", { lead: 0.1 });
        await r.key("2");
        await r.wait(1.5);
      });
      await r.say("Press Enter to save it. For multi-label datasets, the CSV export has one column per class.", async () => {
        await r.key("Enter");
        await r.wait(0.5);
      });
    },
  },
  {
    id: "s07_outro",
    async run(r) {
      await r.card(
        {
          title: "Classification shortcuts",
          keys: [["1–9", "Set tag"], ["Enter", "Done, next"], ["Shift+Enter", "Approve"], ["A / D", "Previous / next"], ["Ctrl+Z", "Undo"], ["Ctrl+Y", "Redo"]],
        },
        { fadeIn: 0.6, narration: ["Here are the shortcuts for classification."], keepAfter: true },
      );
      await r.card(
        { logo: true, title: "You're ready to classify", sub: "Import class folders, tag with the keyboard, and export a folder per class." },
        {
          fadeIn: 0.6,
          narration: [
            "That's image classification in Annota: import class folders, tag new images with the keyboard, review them, and export your dataset.",
            "Thank you for watching.",
          ],
          fadeOut: 1.2,
        },
      );
    },
  },
];
