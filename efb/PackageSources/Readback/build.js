// Bundles the EFB app like the EFB template of the MSFS 2024 SDK: the SDK is a global of the EFB (msfssdk), the styles
// are scoped to the app view.
const copyStaticFiles = require("esbuild-copy-static-files");
const globalExternals = require("@fal-works/esbuild-plugin-global-externals");
const { typecheckPlugin } = require("@jgoz/esbuild-plugin-typecheck");
const esbuild = require("esbuild");
const postcss = require("postcss");
const postCssUrl = require("postcss-url");
const postcssPrefixSelector = require("postcss-prefix-selector");
const sassPlugin = require("esbuild-sass-plugin");

/** Folder of the app in the EFB (OutputDir of the package definition) */
const APP_FOLDER = "Readback";

const config = {
  entryPoints: [`src/${APP_FOLDER}.tsx`],
  keepNames: true,
  bundle: true,
  outdir: "dist",
  sourcemap: false,
  minify: false,
  logLevel: "info",
  target: "es2017",
  define: { BASE_URL: `"coui://html_ui/efb_ui/efb_apps/${APP_FOLDER}"` },
  plugins: [
    copyStaticFiles({ src: "./src/Assets", dest: "./dist/Assets" }),
    globalExternals.globalExternals({
      "@microsoft/msfs-sdk": { varName: "msfssdk", type: "cjs" },
    }),
    sassPlugin.sassPlugin({
      async transform(source) {
        const { css } = await postcss([
          postCssUrl({ url: "copy" }),
          postcssPrefixSelector({ prefix: `.efb-view.${APP_FOLDER}` }),
        ]).process(source, { from: undefined });
        return css;
      },
    }),
    typecheckPlugin({ watch: process.env.SERVING_MODE === "WATCH" }),
  ],
};

if (process.env.SERVING_MODE === "WATCH") {
  esbuild.context(config).then((ctx) => ctx.watch());
} else {
  esbuild.build(config).catch(() => process.exit(1));
}
