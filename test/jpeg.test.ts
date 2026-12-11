import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { decodeJpeg } from "../src/jpeg.ts"

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/jpeg/gradient.jpg")

const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]

/**
 * A one-component baseline JPEG whose Huffman tables give the one-bit code 0
 * for "DC difference 0" and "end of block", so every block costs two bits of
 * scan data. `scan` is the entropy-coded data between SOS and EOI.
 */
function tinyJpeg(width: number, height: number, opts: { sampling?: number; scan?: number[] } = {}): Uint8Array {
  const lengths = new Array(16).fill(0)
  lengths[0] = 1
  return Uint8Array.from([
    0xff, 0xd8,
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(0xc4, [0x00, ...lengths, 0]),
    ...segment(0xc4, [0x10, ...lengths, 0]),
    ...segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, opts.sampling ?? 0x11, 0]),
    ...segment(0xda, [1, 1, 0x00, 0, 63, 0]),
    ...(opts.scan ?? [0x00]),
    0xff, 0xd9,
  ])
}

describe("decodeJpeg limits", () => {
  it("decodes a scan whose data covers every block", () => {
    // 16x16 grey is four blocks, eight bits: one byte of zeros.
    const out = decodeJpeg(tinyJpeg(16, 16))
    expect(out.width).toBe(16)
    expect(out.pixels.length).toBe(16 * 16 * 4)
  })

  it("refuses dimensions past the decoded-image limit before allocating", () => {
    const started = Date.now()
    expect(() => decodeJpeg(tinyJpeg(20000, 20000))).toThrow(/20000x20000 exceeds the 256 MiB decoded-image limit/)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it("fails when the scan data runs out instead of decoding zeros", () => {
    expect(() => decodeJpeg(tinyJpeg(64, 64))).toThrow(/scan data ends before the image does/)
    // Within the size limit, a large header over a few bytes of data fails as soon as the data ends.
    const started = Date.now()
    expect(() => decodeJpeg(tinyJpeg(4096, 4096))).toThrow(/scan data ends before the image does/)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it("refuses sampling factors outside 1 to 4", () => {
    expect(() => decodeJpeg(tinyJpeg(16, 16, { sampling: 0x00 }))).toThrow(/sampling factors 0x0; each must be 1 to 4/)
    expect(() => decodeJpeg(tinyJpeg(16, 16, { sampling: 0x51 }))).toThrow(/sampling factors 5x1/)
    expect(() => decodeJpeg(tinyJpeg(16, 16, { sampling: 0x1f }))).toThrow(/sampling factors 1x15/)
  })

  it("still decodes a real encoder's file, and refuses it cut short", () => {
    const bytes = readFileSync(fixture)
    const whole = decodeJpeg(bytes)
    expect(whole.width).toBeGreaterThan(0)
    // Keep the headers and the first half of the scan data; drop the rest and the end-of-image marker.
    const sos = bytes.indexOf(Buffer.from([0xff, 0xda]))
    const scanStart = sos + 2 + bytes.readUInt16BE(sos + 2)
    const cut = bytes.subarray(0, scanStart + Math.floor((bytes.length - 2 - scanStart) / 2))
    expect(() => decodeJpeg(cut)).toThrow(/scan data ends before the image does/)
  })
})
