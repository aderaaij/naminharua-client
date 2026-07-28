# Getting a photo from your phone into a report

## The constraint

**A photo cannot travel through the conversation.** This is the fact the whole
workflow has to be designed around, and it is worth understanding before
picking a setup, because otherwise every design you try will fail in the same
place.

Two independent reasons:

- **MCP tool inputs are JSON Schema.** There is no image type for tool
  *arguments*. Tool *results* can carry images; inputs cannot.
- **The assistant has no bytes to send.** An image you attach to a chat arrives
  as something the model *perceives*. It has no byte-level handle on the file
  and no way to emit the original back out. It can describe your photo in
  detail; it cannot forward it.

Even ignoring both, the arithmetic is fatal: a 3 MB JPEG is ~4 MB of base64, on
the order of a million tokens.

So the work splits. The **description, type and confirmation** go through the
model, which is the part it is good at — turning "someone dumped a mattress on
the corner" into a correctly-typed Portuguese report against a resolved
address. The **photo** goes through the filesystem, out of band.

`list_photos` is the bridge: it shows the assistant what is in the photo
directory and reads the GPS off each image, so you can say "the one I just
took" instead of transcribing a filename and a coordinate.

## Choosing where the photos land

The server reads `NMR_PHOTO_DIR` **on whatever machine the server process runs
on**. That machine is decided by how you connect:

| You use | Server runs | Photos must reach |
|---|---|---|
| A desktop assistant over stdio | the same desktop | that desktop |
| A web/mobile assistant over HTTP | a host it can reach | that host |

If you want to file from your phone, the server has to be somewhere reachable
over the network — a desktop stdio server cannot be reached from a phone.

Three ways to get the file there, in rough order of how little work they need:

**1. A network share the phone can write to.** If the server host already
mounts a NAS, point `NMR_PHOTO_DIR` at a folder on it and have the phone save
into the same folder over SMB from the Files app. No new code, no new service.
Needs the phone to be on the same network (or a VPN) at the moment you save.

**2. Your NAS's own photo auto-upload.** Most NAS vendors ship a mobile app
that uploads new photos in the background over cellular. Zero interaction —
photos are simply there. The tradeoffs are that you get *every* photo, not just
report ones, and that upload latency is not something you control.

**3. A desktop sync folder.** If the server runs on your desktop, a cloud
storage folder that both the phone and desktop see is the shortest path. Works
anywhere, but only helps for a desktop-hosted server.

## Shoot JPEG, not HEIC

**Set the camera to JPEG once and the entire format problem disappears.**

On iPhone: **Settings → Camera → Formats → Most Compatible.**

Only JPEG has been confirmed against the portal. HEIC may upload and then be
unopenable by the council worker who receives it — which wastes a work order
rather than failing loudly, the worst kind of failure. Converting after the
fact is possible but it is one more step that can silently drop the GPS (see
below), and this setting removes the need entirely. It costs some storage.

`list_photos` reports the format of every file and flags HEIC, so you can check
rather than assume.

## An iOS Shortcut

Only needed if you want a deliberate "file this one" action rather than
auto-uploading everything. Build it in the Shortcuts app.

**Photograph with the normal Camera app, then run the Shortcut from the share
sheet.** Do not use the Shortcuts "Take Photo" action: photos captured inside
Shortcuts do not reliably carry a GPS tag, and the GPS is the thing that saves
you from typing coordinates.

Create a new Shortcut, and in its settings enable **Show in Share Sheet**, with
*Accepted Types* set to **Images**.

| # | Action | Settings |
|---|---|---|
| 1 | **Receive Images from Share Sheet** | This is the shortcut's input. |
| 2 | **Convert Image** | Format **JPEG**. Turn **Preserve Metadata ON**. |
| 3 | **Save File** | Destination: your share or sync folder. Turn **Ask Where to Save OFF** so it is one tap. |

Then: take the photo → open it in Photos → Share → your shortcut.

If the camera is already set to Most Compatible, step 2 is a no-op passthrough
and can be dropped — keep it only if you leave the camera on HEIC.

### Two places the GPS gets silently dropped

This is the part that will waste your time if you do not know it, because
nothing reports an error — the photo simply arrives with no coordinate.

1. **Convert Image with "Preserve Metadata" off.** This is the default in some
   iOS versions. It strips EXIF, GPS included.
2. **The share sheet's own Location toggle.** When sharing from Photos, tap
   **Options** at the top of the share sheet and confirm **Location** is
   included. iOS remembers this per-share and it can be off.

Also make sure Location Services is enabled for the Camera app at all, or the
photo never had a coordinate to begin with.

**Verify on the first photo rather than trusting the setup.** Take one, run the
shortcut, and ask the assistant to call `list_photos`. If the entry shows a
`gps` coordinate, the whole chain works. If it says "No GPS in this photo",
one of the three things above is the cause — and it is much cheaper to find
that out now than while standing in front of a problem you wanted to report.

## What the flow looks like once it works

1. Photograph the problem. Run the shortcut (or let auto-upload do it).
2. Ask the assistant to file a report, describing the problem in whatever
   language you think in.
3. It calls `list_photos`, finds the newest image and its coordinate, picks an
   occurrence type, and drafts a description in Portuguese.
4. It calls `report_occurrence` **without** a token. Nothing is submitted. You
   get the resolved street address, the freguesia, the exact Portuguese text,
   and any open reports of the same type within 50 m.
5. You read that and approve it — this is the step that matters, because it is
   where a wrong address or a duplicate gets caught.
6. It calls again with the token and the report is filed.

## Why the coordinate still needs your eyes

The GPS in a photo is **where the photographer stood, not where the problem
is**. Standing in the road to photograph a pavement resolves to the street
rather than to the building — which is the `idtipo: "8"` payload shape that no
captured submission has ever exercised (see the README's *Known unverified*).

So `list_photos` gives the assistant a starting coordinate, and the
confirmation step shows you the address it resolved to. Read that address. It
is the cheapest possible check against sending a council worker to the wrong
door, and it is the reason the two-call gate exists.
