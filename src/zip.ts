/**
 * The smallest ZIP reader PixelLab's exports need: the central directory,
 * and each entry stored or deflated. No ZIP64, no encryption, no spanning;
 * an archive that uses one is refused rather than misread.
 *
 * The archive arrives over the network, so its sizes are not trusted: each
 * entry inflates only up to the size the central directory declares, the
 * whole archive only up to `maxTotalBytes`, and every entry's CRC-32 must
 * match the directory's.
 */
import * as zlib from "node:zlib"

const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const CENTRAL_FILE_HEADER = 0x02014b50
const LOCAL_FILE_HEADER = 0x04034b50

/**
 * The default ceiling on the bytes one archive may unpack to. Downloads are
 * capped at 64 MiB (`MAX_DOWNLOAD_BYTES`); an export of PNG frames barely
 * compresses, so four times the largest archive PixelKiln will download is
 * generous for real exports and far below what a deflate bomb of that size
 * could claim. It matches the PNG decoder's 256 MiB decoded-image limit.
 */
export const MAX_ZIP_INFLATED_BYTES = 256 * 1024 * 1024

export interface ReadZipOptions {
  /** Most bytes the archive's entries may unpack to in total. Default `MAX_ZIP_INFLATED_BYTES`. */
  maxTotalBytes?: number
}

/** Every file in the archive, by its path inside it. Directory entries are skipped. */
export function readZip(buf: Buffer, opts: ReadZipOptions = {}): Map<string, Buffer> {
  const maxTotalBytes = opts.maxTotalBytes ?? MAX_ZIP_INFLATED_BYTES
  let total = 0
  // The end record is at least 22 bytes and ends with a comment of up to 64 KiB.
  let end = -1
  for (let at = buf.length - 22; at >= Math.max(0, buf.length - 22 - 0xffff); at--) {
    if (buf.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
      end = at
      break
    }
  }
  if (end < 0) throw new Error("not a ZIP archive: no end of central directory record")
  const count = buf.readUInt16LE(end + 10)
  let at = buf.readUInt32LE(end + 16)
  if (count === 0xffff || at === 0xffffffff) throw new Error("ZIP64 archives are not supported")
  const files = new Map<string, Buffer>()
  for (let index = 0; index < count; index++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CENTRAL_FILE_HEADER) {
      throw new Error(`ZIP central directory entry ${index} is malformed`)
    }
    const flags = buf.readUInt16LE(at + 8)
    const method = buf.readUInt16LE(at + 10)
    const expectedCrc = buf.readUInt32LE(at + 16)
    const compressedSize = buf.readUInt32LE(at + 20)
    const size = buf.readUInt32LE(at + 24)
    const nameLength = buf.readUInt16LE(at + 28)
    const extraLength = buf.readUInt16LE(at + 30)
    const commentLength = buf.readUInt16LE(at + 32)
    const localOffset = buf.readUInt32LE(at + 42)
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString("utf8")
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith("/")) continue
    if (flags & 0x1) throw new Error(`ZIP entry ${name} is encrypted`)
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_FILE_HEADER) {
      throw new Error(`ZIP entry ${name} has no local header`)
    }
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28)
    const data = buf.subarray(dataStart, dataStart + compressedSize)
    if (data.length !== compressedSize) throw new Error(`ZIP entry ${name} is truncated`)
    if (method !== 0 && method !== 8) {
      throw new Error(`ZIP entry ${name} uses compression method ${method}; only stored and deflate are read`)
    }
    if (size > maxTotalBytes - total) {
      throw new Error(`ZIP archive unpacks to more than the ${maxTotalBytes}-byte limit`)
    }
    let content: Buffer
    if (method === 0) content = Buffer.from(data)
    else {
      try {
        // Stop at the declared size: a bomb is cut off here, not after it has filled memory.
        content = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, size) })
      } catch (error) {
        if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
          throw new Error(`ZIP entry ${name} inflates past its declared ${size} bytes`)
        }
        throw new Error(`ZIP entry ${name} is not valid deflate data: ${(error as Error).message}`)
      }
    }
    if (content.length !== size) throw new Error(`ZIP entry ${name} inflated to ${content.length} bytes, not ${size}`)
    if (crc32(content) !== expectedCrc) throw new Error(`ZIP entry ${name} fails its CRC-32 check`)
    total += size
    files.set(name, content)
  }
  return files
}

/** zlib.crc32 arrived in Node 22.2; the table below covers earlier 22.x releases. */
const nativeCrc32 = (zlib as { crc32?: (data: Uint8Array) => number }).crc32
let table: Uint32Array | undefined

function crc32(data: Uint8Array): number {
  if (nativeCrc32) return nativeCrc32(data) >>> 0
  return tableCrc32(data)
}

/** CRC-32 (IEEE 802.3, the ZIP polynomial) without zlib. Exported for its test. */
export function tableCrc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
