import { createHash } from "node:crypto";

// Keep legacy formats on the existing representation. Serve only bounded raster
// data as a private image response, never active SVG or arbitrary content types.
export function getStoredRasterAvatar(value: unknown) {
  if (typeof value !== "string" || value.length > 2_800_000) return null;
  const match = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
  if (!match || match[2].length % 4 !== 0) return null;
  return { mime: match[1].toLowerCase(), base64: match[2] };
}

export function sessionAvatarReference(value: string | null | undefined) {
  const image = getStoredRasterAvatar(value);
  if (!image) return value;
  const revision = createHash("sha256").update(image.mime).update(image.base64).digest("hex").slice(0, 16);
  return `/api/auth/avatar?v=${revision}`;
}
