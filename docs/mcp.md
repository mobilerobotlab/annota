# MCP server

`mcp/server.js` is a [Model Context Protocol](https://modelcontextprotocol.io) server over stdio. It lets
Claude, or any other MCP client, work with your projects in the same way you do in the web UI. It is a thin
client of the REST API, so the app must be running (`npm start`). Every change it makes shows up live in any
open browser tab. Annotations written by an agent are marked with `source: "agent"`.

## Setup

| Variable | Default | Meaning |
|---|---|---|
| `ANNOTA_URL` | `http://127.0.0.1:5180` | Where the app is running |

Claude Code:

```bash
claude mcp add annota -- node /absolute/path/to/annota/mcp/server.js
# with a different address:
claude mcp add annota -e ANNOTA_URL=http://127.0.0.1:5190 -- node /absolute/path/to/annota/mcp/server.js
```

Claude Desktop: see the JSON block in the [README](../README.md#mcp-server-claude-and-other-agents).

## Tools

| Tool | What it does |
|---|---|
| `list_projects` | All projects with type, image count and classes |
| `create_project` | New detection, segmentation or classification project |
| `get_project` | Classes (with ids), auto-label settings, members, statistics |
| `add_classes` | Add class names (existing ones are returned unchanged) |
| `import_data` | Import a folder or `.zip` from this computer (YOLO, COCO, VOC, class folders, plain images) |
| `list_images` | Images with status and annotation count; filter by status, split, class or name |
| `view_image` | The image with its annotations drawn, numbered and coloured, plus a pixel grid, and the annotations as JSON |
| `annotate_image` | Replace, append or remove annotations; pixel or normalized coordinates; tags for classification |
| `set_image_status` | Set status, split or assignee for images |
| `auto_annotate` | Run the project's model on one image or a batch (add or replace) |
| `edit_image` | Rotate, flip, crop, resize or pad in place; annotations follow. `dryRun` previews the result |
| `generate_version` | Build a dataset version with a split, preprocessing and augmentation |
| `list_versions` | Generated versions |
| `export_version` | Write a version to a folder in yolo, yolo-seg, coco, voc, folders or csv format |
| `sync_drive` | Sync a Drive-linked project |

## Coordinates

Annotations are stored in **original image pixels**:

- box: `{ "className": "car", "bbox": { "x": 10, "y": 20, "w": 100, "h": 60 } }`, where (x, y) is the top-left corner
- or give `classId` instead of `className`
- polygon: `{ "className": "car", "points": [[10, 20], [110, 20], [110, 80]] }`

`view_image` draws a grid labelled in those same pixel units, so an agent can read positions straight off the
picture. Pass `normalized: true` to `annotate_image` to give 0..1 coordinates instead.

## Example prompts

- "Import `D:\data\parking` into a new detection project called Parking, auto-label it with yolo11x.pt and show me
  the five images with the fewest boxes."
- "Look at every image in the *Parking* project with status *annotated*, fix any missing or wrong boxes, and approve
  the ones that are correct."
- "Make a version with 640×640 letterbox, horizontal flips and ±15° rotation, 3 outputs per image, and export it as
  YOLO to `D:\exports\parking_v1`."
