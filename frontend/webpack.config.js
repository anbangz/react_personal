const path = require("path");

const HtmlWebpackPlugin = require("html-webpack-plugin");

const outputPath = path.join(__dirname, "dist");

function getDevServerPort() {
  // Port 0 asks the OS for an ephemeral port so concurrent worktree agents do not collide.
  if (process.env.AGENT_DYNAMIC_PORT === "1") return 0;
  return process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;
}

module.exports = {
  entry: {
    app: ["./src/index.tsx"]
  },
  output: {
    path: outputPath,
    filename: "bundle.js",
    // Lazy chunks (e.g. the /admin area) get content-hashed names and load from the
    // site root, so deep links like /admin/edit/foo still fetch /admin.<hash>.js.
    chunkFilename: "[name].[contenthash].js",
    publicPath: "/"
  },

  // Enable sourcemaps for debugging webpack's output.
  devtool: "source-map",

  devServer: {
    static: { directory: outputPath },
    compress: true,
    port: getDevServerPort(),
    historyApiFallback: true
  },

  resolve: {
    // Add '.ts' and '.tsx' as resolvable extensions.
    extensions: [".ts", ".tsx", ".js", ".json"]
  },

  module: {
    rules: [
      // All files with a '.ts' or '.tsx' extension will be handled by 'awesome-typescript-loader'.
      {
        test: /\.tsx?$/,
        loader: "ts-loader",
        options: {
          // tsconfig.json targets CommonJS for ts-jest; webpack needs ES modules so
          // dynamic import() becomes a split point instead of an inlined require().
          compilerOptions: { module: "esnext", moduleResolution: "node" }
        }
      },
      {
        test: /\.css$/,
        use: ["style-loader", "css-loader"]
      },
      // Load images
      {
        test: /\.(png|svg|jpg|gif)$/,
        type: "asset/resource"
      },
      // Load markdown files as raw strings
      {
        test: /\.md$/,
        type: "asset/source"
      }

      // // All output '.js' files will have any sourcemaps re-processed by 'source-map-loader'.
      // { enforce: "pre", test: /\.js$/, loader: "source-map-loader" }
    ]
  },

  plugins: [
    new HtmlWebpackPlugin({
      title: "My Website",
      template: __dirname + "/index.html",
      inject: "body"
    })
  ]
};
