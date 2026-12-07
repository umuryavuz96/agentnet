// Release notes: a small Markdown reader (headings, bullets, bold, emphasis, inline code, https links). Output is data,
// never HTML. A classic script with no import or export: the web app imports it for its side effect (ui/update.ts), and
// the desktop app's update window (desktop/src/update.html) loads it with a script tag.
{
  function inline(src) {
    const out = [];
    const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|(?<![\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w*])|(?<![\w_])_([^_\s](?:[^_]*[^_\s])?)_(?![\w_])/g;
    let last = 0, m;
    while ((m = re.exec(src))) {
      if (m.index > last) out.push({ kind: "text", text: src.slice(last, m.index) });
      if (m[1] !== undefined) out.push({ kind: "b", text: m[1] });
      else if (m[2] !== undefined) out.push({ kind: "code", text: m[2] });
      else if (m[5] !== undefined || m[6] !== undefined) out.push({ kind: "em", text: m[5] ?? m[6] });
      else out.push({ kind: "a", text: m[3], href: m[4] });
      last = m.index + m[0].length;
    }
    if (last < src.length) out.push({ kind: "text", text: src.slice(last) });
    return out;
  }

  function notes(md) {
    const out = [];
    let para = [];
    const flush = () => { if (para.length) out.push({ kind: "p", inline: inline(para.join(" ")) }); para = []; };
    for (const raw of md.replace(/\r/g, "").split("\n")) {
      const line = raw.trimEnd();
      const h = /^(#{1,6})\s+(.*)$/.exec(line), li = /^\s*[-*+]\s+(.*)$/.exec(line);
      if (h) { flush(); out.push({ kind: "h", level: h[1].length, inline: inline(h[2]) }); }
      else if (li) { flush(); out.push({ kind: "li", inline: inline(li[1]) }); }
      else if (!line.trim()) flush();
      else para.push(line.trim());
    }
    flush();
    return out;
  }

  globalThis.releaseNotes = { inline, notes };
}
