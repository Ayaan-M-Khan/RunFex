/** Read remote bodies within a byte budget, including chunked and decompressed replies. */
export class ResponseTooLargeError extends Error {
  constructor() { super('The remote response exceeds its size limit.'); }
}

export const readLimitedText = async (response, maxBytes) => (await readLimitedBytes(response, maxBytes)).toString('utf8');

export async function readLimitedBytes(response, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new TypeError('Invalid response byte limit.');
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new ResponseTooLargeError();
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ResponseTooLargeError();
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}
