// Convert binary glTF (.glb) files into self-contained glTF JSON (.json),
// with the binary buffer embedded as a base64 data URI. The game loads the
// .json form because some static hosts don't serve .glb files.
// Usage: node tools/glb-to-json.mjs public/models/*.glb
import fs from 'node:fs';

for (const file of process.argv.slice(2)) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} is not a GLB`);
  let off = 12, json = null, bin = null;
  while (off < b.length) {
    const len = b.readUInt32LE(off), type = b.readUInt32LE(off + 4);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (bin) json.buffers[0].uri = 'data:application/octet-stream;base64,' + bin.toString('base64');
  const out = file.replace(/\.glb$/, '.json');
  fs.writeFileSync(out, JSON.stringify(json));
  console.log(`${out} ${(fs.statSync(out).size / 1024) | 0} KB`);
}
