/**
 * The smallest ZIP reader PixelLab's exports need: the central directory,
 * and each entry stored or deflated. No ZIP64, no encryption, no spanning;
 * an archive that uses one is refused rather than misread.
 */
import { inflateRawSync } from "node:zlib"

const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const CENTRAL_FILE_HEADER = 0x02014b50
const LOCAL_FILE_HEADER = 0x04034b50

/** Every file in the archive, by its path inside it. Directory entries are skipped. */
export function readZip(buf: Buffer): Map<string, Buffer> {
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
    let content: Buffer
    if (method === 0) content = Buffer.from(data)
    else if (method === 8) content = inflateRawSync(data)
    else throw new Error(`ZIP entry ${name} uses compression method ${method}; only stored and deflate are read`)
    if (content.length !== size) throw new Error(`ZIP entry ${name} inflated to ${content.length} bytes, not ${size}`)
    files.set(name, content)
  }
  return files
}
