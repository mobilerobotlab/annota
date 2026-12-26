# Team work with Google Drive

A project can be linked to a Google Drive folder. Each teammate runs their own copy of the tool, signs in with
their own Google account and syncs with the shared folder. Drive is only storage: the tool never runs in the
cloud and no other server is involved.

## 1. Create an OAuth client (once per team)

Google requires every app that uses the Drive API to have its own OAuth client. The client is free.

1. Open <https://console.cloud.google.com/>, create a project (any name), and enable the **Google Drive API**
   (*APIs & Services → Library*).
2. *APIs & Services → OAuth consent screen*: choose **External**, enter an app name and your e-mail, and add
   every teammate's Google address under **Test users**. While the app is in *Testing* mode only those
   accounts can sign in, which is what you want for a private team tool.
3. *APIs & Services → Credentials → Create credentials → OAuth client ID*, application type **Desktop app**.
4. Copy the client ID and client secret. In the tool, open any project's **Team** page and paste them, or set
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` before starting the server. Teammates can use the same client.

The credentials are stored in `data/secrets/google.json` on your computer (the data folder is git-ignored).
Google treats the secret of a desktop client as not confidential, and the sign-in also uses PKCE.

### Why the full Drive scope?

The narrower `drive.file` scope only lets an app see files that the app itself created *for that user*. A
folder created by a teammate and shared with you would be invisible, so team sync needs
`https://www.googleapis.com/auth/drive`. The tool only reads and writes inside the folder you link.

## 2. Link a project

On the **Team** page:

1. **Sign in with Google.** A Google window opens. The login returns to
   `http://localhost:5180/api/drive/callback`, which is allowed automatically for desktop clients.
2. **Link to Drive:** create a new folder (optionally inside a parent folder) or paste the link of an existing
   folder. The tool uploads the project.
3. **Invite:** enter teammates' e-mail addresses. They get editor access to the folder.

A teammate joins from the project list with **Join a team project**, pasting the folder link. The tool
downloads the project and from then on syncs it like any linked project.

## 3. How sync works

The folder contains `project.json`, `images/` and `records/` (one small JSON file per image, holding its
annotations, status, assignee and comments). Sync runs when you press **Sync now**, or every N minutes if you
turn on auto sync.

For each file, the tool compares the local MD5, the MD5 that Drive reports, and the MD5 both sides had after the
last sync:

| local | Drive | action |
|---|---|---|
| changed | unchanged | upload |
| unchanged | changed | download |
| changed | changed | merge |

- **Records (annotations):** the version with the newer `updatedAt` wins. The other version is saved under
  `conflicts/` in the project folder, so no work is lost silently.
- **project.json:** settings come from the newer side. Classes and members are merged (union by id). In
  Drive-linked projects new classes get random ids, so two people who add a class at the same time never clash.
- **Images:** an image is never changed in place by two people at once in normal use. If it happens
  (for example both rotate it), the newer file wins.
- **Deleting** never removes anything from Drive. A deleted image is marked in its record, and that mark syncs.

Images upload before records and records before `project.json`, so a teammate never receives an annotation for an
image that is not there yet.

### Working well as a team

- Split the work with **assignees** (Images → select → Assign) so two people rarely edit the same image.
- Sync before you start and when you stop.
- Use **Approve** for reviewed images. Batch auto-labeling never touches approved images.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Access blocked: app has not completed verification" | Add the account under *Test users* on the consent screen |
| `redirect_uri_mismatch` | The client must be of type **Desktop app**, not Web |
| A teammate cannot see the folder | Invite them from the Team page, or share the folder in Drive with editor access |
| Sign-in window says the page cannot be reached | Open the tool as `http://localhost:5180` or `http://127.0.0.1:5180`, the same address the server listens on |
