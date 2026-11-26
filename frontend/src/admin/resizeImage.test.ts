import { fitWithin, jpegFilename, resizeImage } from "./resizeImage";

describe("fitWithin", () => {
  it("scales the long edge down to maxEdge, keeping the aspect ratio", () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(5000, 10, 2048)).toEqual({ width: 2048, height: 4 });
  });

  it("never upscales and never returns a zero dimension", () => {
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(2048, 2048, 2048)).toEqual({ width: 2048, height: 2048 });
    expect(fitWithin(10000, 1, 2048)).toEqual({ width: 2048, height: 1 });
  });
});

describe("jpegFilename", () => {
  it.each([
    ["IMG_0001.HEIC", "IMG_0001.jpg"],
    ["photo.png", "photo.jpg"],
    ["beach.jpeg", "beach.jpg"],
    ["no-extension", "no-extension.jpg"],
    ["", "photo.jpg"],
    [".hidden", "photo.jpg"],
  ])("%j -> %j", (name, expected) => {
    expect(jpegFilename(name)).toBe(expected);
  });
});

describe("resizeImage", () => {
  interface Call {
    width: number;
    height: number;
    type?: string;
    quality?: number;
  }
  let calls: Call[];
  let ctx: { fillStyle: string; fillRect: jest.Mock; drawImage: jest.Mock };
  let blobResult: Blob | null;

  beforeEach(() => {
    calls = [];
    blobResult = new Blob(["out"], { type: "image/jpeg" });
    ctx = { fillStyle: "", fillRect: jest.fn(), drawImage: jest.fn() };
    jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
    jest
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation(function (
        this: HTMLCanvasElement,
        callback: BlobCallback,
        type?: string,
        quality?: number
      ) {
        calls.push({ width: this.width, height: this.height, type, quality });
        callback(blobResult);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (window as { createImageBitmap?: unknown }).createImageBitmap;
  });

  function fakeBitmap(width: number, height: number) {
    const bitmap = { width, height, close: jest.fn() };
    Object.defineProperty(window, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: jest.fn(async () => bitmap),
    });
    return bitmap;
  }

  const file = new File(["raw"], "big.png", { type: "image/png" });

  it("draws onto a canvas no larger than maxEdge and encodes JPEG at the given quality", async () => {
    const bitmap = fakeBitmap(4000, 3000);

    const blob = await resizeImage(file);

    expect(blob).toBe(blobResult);
    expect(calls).toEqual([{ width: 2048, height: 1536, type: "image/jpeg", quality: 0.85 }]);
    expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 2048, 1536);
    // JPEG has no alpha: transparent pixels are painted white, not black.
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 2048, 1536);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("honours custom maxEdge and quality", async () => {
    fakeBitmap(1000, 2000);
    await resizeImage(file, 500, 0.5);
    expect(calls).toEqual([{ width: 250, height: 500, type: "image/jpeg", quality: 0.5 }]);
  });

  it("re-encodes small images without upscaling them", async () => {
    fakeBitmap(640, 480);
    await resizeImage(file);
    expect(calls).toEqual([{ width: 640, height: 480, type: "image/jpeg", quality: 0.85 }]);
  });

  it("rejects when the image can't be decoded", async () => {
    Object.defineProperty(window, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: jest.fn(async () => {
        throw new Error("bad image");
      }),
    });
    // jsdom's <img> never loads, so stub the fallback decoder to fail too.
    const revoke = jest.fn();
    jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake");
    jest.spyOn(URL, "revokeObjectURL").mockImplementation(revoke);
    jest.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
      this: HTMLImageElement
    ) {
      setTimeout(() => this.onerror?.(new Event("error")), 0);
    });

    await expect(resizeImage(file)).rejects.toThrow(/couldn't read big\.png/i);
    expect(revoke).toHaveBeenCalledWith("blob:fake");
  });

  it("rejects when the canvas can't encode", async () => {
    fakeBitmap(100, 100);
    blobResult = null;
    await expect(resizeImage(file)).rejects.toThrow(/couldn't convert/i);
  });
});

describe("resizeImage HEIC", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete (window as { createImageBitmap?: unknown }).createImageBitmap;
  });

  function failAllDecoders() {
    Object.defineProperty(window, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: jest.fn(async () => {
        throw new Error("bad image");
      }),
    });
    jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:fake");
    jest.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    jest.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
      this: HTMLImageElement
    ) {
      setTimeout(() => this.onerror?.(new Event("error")), 0);
    });
  }

  const heicMessage =
    "HEIC photos aren't supported in this browser — export as JPEG and try again.";

  it.each([
    ["IMG_0001.HEIC", ""],
    ["IMG_0002.heif", ""],
    ["photo", "image/heic"],
    ["photo", "image/heif"],
  ])("explains an undecodable HEIC/HEIF photo (%j, %j)", async (name, type) => {
    failAllDecoders();
    await expect(resizeImage(new File(["raw"], name, { type }))).rejects.toThrow(heicMessage);
  });

  it("keeps the generic message for other undecodable files", async () => {
    failAllDecoders();
    await expect(
      resizeImage(new File(["raw"], "broken.jpg", { type: "image/jpeg" }))
    ).rejects.toThrow(/couldn't read broken\.jpg/i);
  });
});
