// A small reader for Electron's asar archives: a length-prefixed JSON index, then the files one after another.
import fs from 'node:fs';
import path from 'node:path';

export function openAsar(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const read = (length, at) => {
      const out = Buffer.alloc(length);
      if (fs.readSync(fd, out, 0, length, at) !== length) throw new Error(`${file} is cut short.`);
      return out;
    };
    const head = read(16, 0);
    const base = 8 + head.readUInt32LE(4);
    const length = head.readUInt32LE(12);
    if (head.readUInt32LE(0) !== 4 || base > size || 16 + length > base) throw new Error(`${file} is not an asar archive.`);
    const entries = new Map();
    const walk = (dir, at) => {
      for (const [name, node] of Object.entries(dir.files)) {
        const full = at + name;
        if (node.files) walk(node, `${full}/`);
        else if (!node.link) entries.set(full, node);
      }
    };
    walk(JSON.parse(read(length, 16).toString('utf8')), '');
    return {
      list: () => [...entries.keys()],
      size: (f) => entries.get(f).size,
      read: (f) => {
        const node = entries.get(f);
        return node.unpacked ? fs.readFileSync(path.join(`${file}.unpacked`, f)) : read(node.size, base + Number(node.offset));
      },
      close: () => fs.closeSync(fd),
    };
  } catch (e) { fs.closeSync(fd); throw e; }
}

// The same three functions for an app packed without asar.
export function openFolder(root) {
  const files = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(at);
      else if (e.isFile()) files.push(at);
    }
  };
  walk('');
  return { list: () => files, size: (f) => fs.statSync(path.join(root, f)).size, read: (f) => fs.readFileSync(path.join(root, f)), close: () => {} };
}
