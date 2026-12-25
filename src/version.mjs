import fs from "node:fs";

const pkgUrl = new URL("../package.json", import.meta.url);
const pkg = JSON.parse(fs.readFileSync(pkgUrl, "utf-8"));

export const PKG_NAME = pkg.name || "wechat-bridge-mcp";
export const PKG_VERSION = pkg.version || "0.0.0";
