/** The kind of a thinking block, as its signature names it: base64 of a protobuf, field 2 -> field 1 -> field 8 (a string).
 *  "narration" is prose between tool calls whose `thinking` text is a server summary. A signature that does not read that
 *  way gives undefined. */
export function blockKind(signature: string): string | undefined {
  if (typeof signature !== "string") return;
  let at: Uint8Array | undefined = Buffer.from(signature, "base64");
  for (const n of [2, 1, 8]) at = at && field(at, n);
  return at?.length ? Buffer.from(at).toString("utf8") : undefined;
}

/** The bytes of the first length-delimited field `want` of one protobuf message. */
function field(buf: Uint8Array, want: number): Uint8Array | undefined {
  let i = 0;
  const varint = () => {
    for (let v = 0, scale = 1; i < buf.length; scale *= 128) {
      const b = buf[i++]!;
      v += (b & 127) * scale;
      if (b < 128) return v;
    }
    return -1;
  };
  while (i < buf.length) {
    const tag = varint(), wire = tag % 8;
    if (tag < 0) return;
    if (wire === 0) { if (varint() < 0) return; }
    else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else if (wire === 2) {
      const len = varint();
      if (len < 0 || i + len > buf.length) return;
      if (Math.floor(tag / 8) === want) return buf.subarray(i, i + len);
      i += len;
    } else return;
  }
}
