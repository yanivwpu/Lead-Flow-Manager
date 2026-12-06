import { extname } from "node:path";
import sharp from "sharp";
import { NEIGHBORHOOD_GUIDE_MAX_PHOTO_BYTES } from "@shared/agent/neighborhoodPages";
import { declaredWebchatImageMime, sniffWebchatImageMime, type WebchatSafeImageMime } from "@shared/webchatImagePolicy";

const MAX_PIXELS = 40_000_000;
const MAX_EDGE = 8192;
const OUTPUT_EDGE = 2400;
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
const formats = {
  "image/jpeg": { decoder: "jpeg", extensions: [".jpg", ".jpeg"] },
  "image/png": { decoder: "png", extensions: [".png"] },
  "image/webp": { decoder: "webp", extensions: [".webp"] },
};

type PhotoResult =
  | { ok: true; buffer: Buffer; mime: WebchatSafeImageMime }
  | { ok: false; code: "imageMissing" | "imageSize" | "imageType" | "imageMismatch" | "imageDimensions" |
      "imageAnimated" | "imageProcessing" | "imageOutputSize"; reason: string };

export async function prepareNeighborhoodPhoto(file?: {
  buffer: Buffer; originalname: string; mimetype: string;
}): Promise<PhotoResult> {
  if (!file?.buffer.length) return { ok: false, code: "imageMissing", reason: "empty" };
  if (file.buffer.length > NEIGHBORHOOD_GUIDE_MAX_PHOTO_BYTES) {
    return { ok: false, code: "imageSize", reason: "input_size_limit" };
  }
  const mime = sniffWebchatImageMime(file.buffer);
  if (!mime) return { ok: false, code: "imageType", reason: "unrecognized_signature" };
  const declared = file.mimetype.split(";")[0].trim().toLowerCase();
  const declaredImageMime = declaredWebchatImageMime(declared);
  const genericMime = ["", "application/octet-stream", "binary/octet-stream"].includes(declared);
  if (!genericMime && declaredImageMime !== mime) {
    return { ok: false, code: declaredImageMime ? "imageMismatch" : "imageType", reason: "mime_mismatch" };
  }
  const format = formats[mime];
  const ext = extname(file.originalname).toLowerCase();
  if (ext && !format.extensions.includes(ext)) {
    return { ok: false, code: "imageMismatch", reason: "extension_mismatch" };
  }

  try {
    // Read header dimensions before decoding. The processing pipeline also enforces its own pixel limit.
    const { width, height, pages, format: decodedFormat } = await sharp(file.buffer).metadata();
    if (decodedFormat !== format.decoder || !width || !height) {
      return { ok: false, code: "imageProcessing", reason: "invalid_header" };
    }
    if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
      return { ok: false, code: "imageDimensions", reason: "pixel_or_edge_limit" };
    }
    if ((pages ?? 1) > 1) return { ok: false, code: "imageAnimated", reason: "multiple_frames" };

    // Re-encode from pixels to strip metadata and preserve transparency in graphics.
    const image = sharp(file.buffer, { limitInputPixels: MAX_PIXELS, failOn: "warning" })
      .autoOrient()
      .resize({ width: OUTPUT_EDGE, height: OUTPUT_EDGE, fit: "inside", withoutEnlargement: true });
    const jpeg = mime === "image/jpeg";
    const buffer = await (jpeg ? image.jpeg({ quality: 85, mozjpeg: true }) : image.webp({ quality: 88 })).toBuffer();
    if (buffer.length > MAX_OUTPUT_BYTES) return { ok: false, code: "imageOutputSize", reason: "encoded_size_limit" };
    return { ok: true, buffer, mime: jpeg ? "image/jpeg" : "image/webp" };
  } catch {
    return { ok: false, code: "imageProcessing", reason: "sharp_decode_or_encode" };
  }
}
