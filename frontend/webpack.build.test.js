const fs = require("fs");
const os = require("os");
const path = require("path");
const timers = require("timers");
const webpack = require("webpack");

// The repo's Jest environment is jsdom, which hides Node's setImmediate; webpack needs it.
if (typeof global.setImmediate === "undefined") {
  global.setImmediate = timers.setImmediate;
  global.clearImmediate = timers.clearImmediate;
}

const ADMIN_SOURCE = /[\\/]src[\\/]admin[\\/]/;

function compile(config) {
  return new Promise((resolve, reject) => {
    webpack(config, (err, stats) => {
      if (err) {
        reject(err);
        return;
      }
      if (stats.hasErrors()) {
        reject(new Error(stats.toString({ all: false, errors: true })));
        return;
      }
      resolve(stats);
    });
  });
}

function moduleNames(chunk) {
  const names = [];
  const visit = (mod) => {
    if (mod.name) names.push(mod.name);
    (mod.modules || []).forEach(visit);
  };
  (chunk.modules || []).forEach(visit);
  return names;
}

describe("webpack build output", () => {
  let outDir;

  afterAll(() => {
    if (outDir) fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("emits admin code only in a lazy chunk loaded from an absolute path", async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "webpack-admin-chunk-"));
    jest.resetModules();
    const base = require("./webpack.config.js");
    const config = {
      ...base,
      mode: "development",
      devtool: false,
      output: { ...base.output, path: outDir },
    };

    const stats = await compile(config);
    const json = stats.toJson({ all: false, chunks: true, chunkModules: true, publicPath: true });

    expect(json.publicPath).toBe("/");

    const initialChunks = json.chunks.filter((chunk) => chunk.initial);
    const lazyChunks = json.chunks.filter((chunk) => !chunk.initial);

    const initialModules = initialChunks.flatMap(moduleNames);
    expect(initialModules.length).toBeGreaterThan(0);
    expect(initialModules.filter((name) => ADMIN_SOURCE.test(name))).toEqual([]);

    const adminChunk = lazyChunks.find((chunk) =>
      moduleNames(chunk).some((name) => /src[\\/]admin[\\/]AdminRoutes\.tsx/.test(name))
    );
    expect(adminChunk).toBeDefined();
    expect(adminChunk.files.length).toBeGreaterThan(0);
  }, 120000);
});
