import { describe, expect, it } from "vitest"
import { crc32, deflateRawSync } from "node:zlib"
import { MAX_ZIP_INFLATED_BYTES, readZip, tableCrc32 } from "../src/zip.ts"

interface Entry {
  name: string
  content: Buffer
  deflate?: boolean
  /** Overrides what the central directory says, to build a lying archive. */
  declaredSize?: number
  declaredCrc?: number
}

/** A minimal archive with each entry's sizes and CRC as given (or true). */
function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const data = entry.deflate ? deflateRawSync(entry.content) : entry.content
    const name = Buffer.from(entry.name)
    const size = entry.declaredSize ?? entry.content.length
    const crc = entry.declaredCrc ?? crc32(entry.content)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(entry.deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(entry.deflate ? 8 : 0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, data)
    centrals.push(central, name)
    offset += 30 + name.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

describe("readZip limits", () => {
  it("reads honest stored and deflated entries", () => {
    const files = readZip(zip([
      { name: "a.txt", content: Buffer.from("stored") },
      { name: "b.txt", content: Buffer.from("deflated ".repeat(100)), deflate: true },
      { name: "empty.txt", content: Buffer.alloc(0), deflate: true },
    ]))
    expect(files.get("a.txt")?.toString()).toBe("stored")
    expect(files.get("b.txt")?.toString()).toBe("deflated ".repeat(100))
    expect(files.get("empty.txt")?.length).toBe(0)
  })

  it("stops inflating an entry at its declared size", () => {
    // 8 MiB of zeros deflates to a few KiB; the directory claims 10 bytes.
    const bomb = zip([{ name: "a.png", content: Buffer.alloc(8 * 1024 * 1024), deflate: true, declaredSize: 10 }])
    expect(bomb.length).toBeLessThan(64 * 1024)
    expect(() => readZip(bomb)).toThrow(/inflates past its declared 10 bytes/)
  })

  it("caps the bytes one archive may unpack to", () => {
    const entries = [0, 1, 2].map((i) => ({ name: `f${i}.bin`, content: Buffer.alloc(1024, i), deflate: true }))
    expect(readZip(zip(entries), { maxTotalBytes: 3 * 1024 }).size).toBe(3)
    expect(() => readZip(zip(entries), { maxTotalBytes: 3 * 1024 - 1 })).toThrow(/more than the 3071-byte limit/)
    expect(MAX_ZIP_INFLATED_BYTES).toBe(256 * 1024 * 1024)
  })

  it("refuses an entry whose CRC-32 does not match the directory", () => {
    const content = Buffer.from("hello")
    expect(() => readZip(zip([{ name: "a.png", content, declaredCrc: 0xdeadbeef }]))).toThrow(/a\.png fails its CRC-32 check/)
    expect(() => readZip(zip([{ name: "b.png", content, deflate: true, declaredCrc: 0xdeadbeef }]))).toThrow(/b\.png fails its CRC-32 check/)
  })

  it("refuses deflate data that does not decode", () => {
    const archive = zip([{ name: "c.bin", content: Buffer.from("x".repeat(64)), deflate: true }])
    // Corrupt the first deflate byte (after the 30-byte header and 5-byte name) into a reserved block type.
    archive[35] = 0xff
    expect(() => readZip(archive)).toThrow(/c\.bin is not valid deflate data/)
  })

  it("computes the same CRC-32 as zlib without it", () => {
    for (const sample of [Buffer.alloc(0), Buffer.from("123456789"), Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 31) & 255))]) {
      expect(tableCrc32(sample)).toBe(crc32(sample))
    }
    expect(tableCrc32(Buffer.from("123456789"))).toBe(0xcbf43926)
  })
})
