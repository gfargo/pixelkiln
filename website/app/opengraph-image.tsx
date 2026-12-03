import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt =
  "The PixelKiln kiln mark and wordmark, \"Game-ready pixel art, with receipts.\", beside a pixel-art knight made with PixelKiln.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const png = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;

/** The home page's hero knight, flattened from its seven paperdoll layers; rebuild with scripts/og-knight.ts. */
const knight = png(readFileSync(join(process.cwd(), "public/brand/og-knight.png")));
/** The kiln mark is 128px pixel art; this copy doubles each pixel so it stays crisp at card size. */
const mark = png(readFileSync(join(process.cwd(), "public/brand/kiln-mark-2x.png")));

const INK = "#17150f";
const CREAM = "#f3ead6";
const EMBER = "#ff6b35";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", backgroundColor: INK, color: CREAM, fontFamily: "Geist" }}>
        <div
          style={{
            width: 470,
            height: "100%",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            backgroundColor: EMBER,
            paddingBottom: 56,
          }}
        >
          <img src={knight} width={343} height={455} alt="" />
        </div>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 64px 0 72px" }}>
          <img src={mark} width={256} height={256} alt="" style={{ marginLeft: -20 }} />
          <span style={{ marginTop: 18, fontSize: 104, fontWeight: 600, lineHeight: 1, letterSpacing: "-0.05em" }}>PixelKiln</span>
          <div style={{ marginTop: 16, display: "flex", flexDirection: "column", fontSize: 38, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
            <span>Game-ready pixel art,</span>
            <span>with receipts.</span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Geist", data: readFileSync(join(process.cwd(), "app/fonts/Geist-Regular.ttf")), weight: 400, style: "normal" },
        { name: "Geist", data: readFileSync(join(process.cwd(), "app/fonts/Geist-SemiBold.ttf")), weight: 600, style: "normal" },
      ],
    },
  );
}
