import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { prepareNeighborhoodPhoto } from "../server/agentPage/neighborhoodPhotoUpload";
import { NEIGHBORHOOD_GUIDE_MAX_PHOTO_BYTES } from "../shared/agent/neighborhoodPages";
import { inspectWebchatImageBuffer } from "../shared/webchatImagePolicy";

test("large transparent artwork is safely resized without changing the webchat limit", async () => {
  const width = 2800;
  const height = 900;
  const buffer = await sharp(randomBytes(width * height * 4), { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 0 }).withExif({ IFD0: { Artist: "Private author" } }).toBuffer();
  assert.ok(buffer.length > 5 * 1024 * 1024);
  assert.deepEqual(inspectWebchatImageBuffer(buffer), { ok: false, reason: "too_large" });
  const result = await prepareNeighborhoodPhoto({ buffer, originalname: "render.PNG", mimetype: "application/octet-stream" });
  assert.ok(result.ok);
  assert.equal(result.mime, "image/webp");
  const metadata = await sharp(result.buffer).metadata();
  assert.equal(metadata.width, 2400);
  assert.equal(metadata.hasAlpha, true);
  assert.equal(metadata.exif, undefined);
  assert.ok(result.buffer.length <= 5 * 1024 * 1024);
});

test("JPEG orientation is applied and WebP decodes; invalid uploads get actionable rejection codes", async () => {
  const source = sharp({ create: { width: 120, height: 80, channels: 3, background: "red" } });
  const buffer = await source.clone().jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const file = { buffer, originalname: "camera.jpeg", mimetype: "image/jpg" };
  const result = await prepareNeighborhoodPhoto(file);
  assert.ok(result.ok);
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.width, 80);
  assert.equal(meta.height, 120);
  assert.equal(meta.exif, undefined);
  const webp = await source.clone().webp().toBuffer();
  assert.ok((await prepareNeighborhoodPhoto({ buffer: webp, originalname: "image.webp", mimetype: "" })).ok);

  for (const [invalid, code] of [
    [{ ...file, mimetype: "image/png" }, "imageMismatch"],
    [{ ...file, originalname: "unsafe.svg" }, "imageMismatch"],
    [{ ...file, buffer: Buffer.from("<svg>disguised</svg>") }, "imageType"],
    [{ ...file, buffer: buffer.subarray(0, 25) }, "imageProcessing"],
    [{ ...file, buffer: Buffer.alloc(NEIGHBORHOOD_GUIDE_MAX_PHOTO_BYTES + 1) }, "imageSize"],
    [undefined, "imageMissing"],
  ] as const) {
    const rejected = await prepareNeighborhoodPhoto(invalid);
    assert.ok(!rejected.ok);
    assert.equal(rejected.code, code);
  }
  const wide = await sharp({ create: { width: 8193, height: 10, channels: 3, background: "red" } }).jpeg().toBuffer();
  const rejected = await prepareNeighborhoodPhoto({ ...file, buffer: wide });
  assert.ok(!rejected.ok);
  assert.equal(rejected.code, "imageDimensions");
});
