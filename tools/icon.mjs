import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const root = "src-tauri/icons/";
mkdirSync(root, { recursive: true });
const svg = readFileSync("public/logo.svg");
const sizes = [32, 128, 256];
const png = sizes.map((width) =>
  new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng(),
);
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let pos = header.length;
sizes.forEach((s, i) => {
  const offset = 6 + 16 * i;
  header[offset] = header[offset + 1] = s % 256;
  header.writeUInt16LE(1, offset + 4);
  header.writeUInt16LE(32, offset + 6);
  header.writeUInt32LE(png[i].length, offset + 8);
  header.writeUInt32LE(pos, offset + 12);
  pos += png[i].length;
  writeFileSync(root + (s === 256 ? "icon" : s + "x" + s) + ".png", png[i]);
});
writeFileSync(root + "icon.ico", Buffer.concat([header, ...png]));
