// Illustration image validation for the Federation MCP gateway.
// Authors attach their own illustrations as baseline or progressive JPEG
// (the web client converts any picked image to JPEG in the browser). The
// gateway parses the JPEG header itself — no decoder, no external fetch — and
// accepts only 8-bit grayscale or YCbCr/RGB images within fixed size caps, so
// every export format (PDF DCTDecode, EPUB, DOCX, Markdown) can embed the
// exact same bytes.
import { PolicyError } from './policy.mjs';

export const MAX_IMAGE_BYTES = 400 * 1024;          // per illustration
export const MAX_BOOK_IMAGE_BYTES = 900 * 1024;     // all illustrations of one book (keeps every export row < 2 MB)
export const MAX_IMAGE_DIMENSION = 6000;

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

export function decodeBase64(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new PolicyError(400, 'invalid_image', 'imageBase64 must be standard base64');
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeBase64(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

// Returns {width, height, components, mimeType:'image/jpeg'} or throws.
export function inspectJpeg(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 64) throw new PolicyError(400, 'invalid_image', 'image is too small to be a JPEG');
  if (bytes.length > MAX_IMAGE_BYTES) throw new PolicyError(413, 'image_too_large', `an illustration may be at most ${MAX_IMAGE_BYTES} bytes`);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PolicyError(415, 'unsupported_image', 'illustrations must be JPEG images (the web client converts other formats)');
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) throw new PolicyError(400, 'invalid_image', 'malformed JPEG marker stream');
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) { i++; marker = bytes[i + 1]; }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd7) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) throw new PolicyError(400, 'invalid_image', 'truncated JPEG segment');
    if (SOF.has(marker)) {
      const precision = bytes[i + 4];
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      const components = bytes[i + 9];
      if (precision !== 8) throw new PolicyError(415, 'unsupported_image', 'only 8-bit JPEG images are supported');
      if (components !== 1 && components !== 3) throw new PolicyError(415, 'unsupported_image', 'only grayscale or colour (RGB/YCbCr) JPEG images are supported');
      if (!width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        throw new PolicyError(415, 'unsupported_image', `image dimensions must be between 1 and ${MAX_IMAGE_DIMENSION} pixels`);
      }
      return { width, height, components, mimeType: 'image/jpeg' };
    }
    i += 2 + len;
  }
  throw new PolicyError(400, 'invalid_image', 'no JPEG frame header found');
}
