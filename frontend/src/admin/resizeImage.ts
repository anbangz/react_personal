/**
 * Browser-side photo resizing. API Gateway rejects request bodies of ~5 MB and
 * more, so every photo is redrawn onto a canvas no larger than `maxEdge` on its
 * long edge and re-encoded as JPEG before upload. Re-encoding also drops EXIF
 * metadata (including GPS location).
 */

export interface Size {
  width: number;
  height: number;
}

/** Scales (width, height) down so the long edge is at most maxEdge; never upscales. */
export function fitWithin(width: number, height: number, maxEdge: number): Size {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) {
    return { width, height };
  }
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The upload filename for a re-encoded photo: same base name, `.jpg` extension. */
export function jpegFilename(name: string): string {
  const dot = name.lastIndexOf(".");
  const base = dot >= 0 ? name.slice(0, dot) : name;
  return `${base || "photo"}.jpg`;
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

function decodeWithImageElement(file: File): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () =>
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        release: () => URL.revokeObjectURL(url),
      });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Couldn't read ${file.name || "the photo"} as an image.`));
    };
    img.src = url;
  });
}

const HEIC_MESSAGE =
  "HEIC photos aren't supported in this browser — export as JPEG and try again.";

function isHeic(file: File): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

async function decode(file: File): Promise<DecodedImage> {
  try {
    return await decodeAny(file);
  } catch (err) {
    // Only Safari decodes HEIC/HEIF; elsewhere say what to do instead.
    if (isHeic(file)) throw new Error(HEIC_MESSAGE);
    throw err;
  }
}

async function decodeAny(file: File): Promise<DecodedImage> {
  if (typeof window.createImageBitmap === "function") {
    try {
      const bitmap = await window.createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Some browsers can't decode every format (or option) here; try <img>.
    }
  }
  return decodeWithImageElement(file);
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Couldn't convert the photo to JPEG."));
        }
      },
      type,
      quality
    );
  });
}

export async function resizeImage(
  file: File,
  maxEdge: number = 2048,
  quality: number = 0.85
): Promise<Blob> {
  const image = await decode(file);
  try {
    const { width, height } = fitWithin(image.width, image.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Couldn't convert the photo: canvas is not available.");
    }
    // JPEG has no transparency; paint a white background instead of black.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image.source, 0, 0, width, height);

    return await canvasToBlob(canvas, "image/jpeg", quality);
  } finally {
    image.release();
  }
}
