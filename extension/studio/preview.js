"use strict";

globalThis.StudioPreview = (() => {
  const substitutions = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
    ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", trade: "™",
    lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”"
  };
  function decodeText(value) {
    return String(value || "").replace(/&(#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi, (raw, key) => {
      if (!key.startsWith("#")) return Object.hasOwn(substitutions, key) ? substitutions[key] : raw;
      const hex = key[1].toLowerCase() === "x";
      const point = parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point) : "\ufffd";
    });
  }
  function readable(tokens) {
    return (tokens || []).map((token) => {
      if (token.type === "br") return "\n";
      if (token.type === "codespan" || token.type === "html") return token.text;
      if (token.tokens) return readable(token.tokens);
      return decodeText(token.text);
    }).join("");
  }
  function metadataValue(raw) {
    const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:\s*#.*)?$/.exec(raw);
    if (quoted?.[1].startsWith("'")) return quoted[1].slice(1, -1).replaceAll("''", "'");
    if (quoted) {
      try { return JSON.parse(quoted[1]); } catch { return quoted[1].slice(1, -1); }
    }
    return raw.replace(/\s+#.*$/, "").trim();
  }
  function frontmatter(lines) {
    const meta = { offsetLine: 0 };
    if (!/^---[ \t]*$/.test(lines[0])) return meta;
    const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line));
    if (end < 0 || !lines.slice(1, end).some((line) => /^[\p{L}\w-]+\s*:/u.test(line))) return meta;
    meta.offsetLine = end + 1;
    for (let i = 1; i < end; i++) {
      const pair = /^(title|标题|標題|cover|封面)\s*:\s*(.*)$/i.exec(lines[i]);
      if (!pair) continue;
      const key = /^(title|标题|標題)$/i.test(pair[1]) ? "title" : "cover";
      const line = i + 1;
      let value = metadataValue(pair[2].trim());
      if (/^[>|][+-]?$/.test(value)) {
        const parts = [];
        while (i + 1 < end && /^(?:[ \t]|$)/.test(lines[i + 1])) parts.push(lines[++i].trim());
        value = parts.join(value[0] === ">" ? " " : "\n").trim();
      }
      if (value) { meta[key] = value; meta[key + "Line"] = line; }
    }
    return meta;
  }
  function lexer() {
    return new globalThis.marked.Marked({
      gfm: true,
      extensions: [{
        name: "wikiPicture",
        level: "inline",
        start(text) { return text.indexOf("![["); },
        tokenizer(text) {
          const match = /^!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/.exec(text);
          if (!match || !/\.(?:png|jpe?g|webp|gif|svg|avif|bmp|heic|tiff?)(?:[?#].*)?$/i.test(match[1])) return;
          const alias = match[2] && !/^\d+(?:x\d+)?$/i.test(match[2]) ? match[2] : "";
          return { type: "wikiPicture", raw: match[0], href: match[1].trim(), text: alias };
        }
      }]
    });
  }
  function lineNumber(starts, position) {
    let left = 0, right = starts.length;
    while (left + 1 < right) {
      const mid = (left + right) >>> 1;
      if (starts[mid] <= position) left = mid;
      else right = mid;
    }
    return left + 1;
  }
  // Marked strips quote and list prefixes before lexing nested blocks. Match the
  // child's lines in order inside its parent's source span, retaining physical lines.
  function takeSpan(source, scope, raw) {
    const initial = scope.pos;
    if (!raw || (source.startsWith(raw, initial) && initial + raw.length <= scope.end)) {
      scope.pos += raw?.length || 0;
      return { pos: initial, end: scope.pos };
    }
    let start = -1, tail = initial;
    const pieces = raw.split("\n");
    for (let i = 0; i < pieces.length; i++) {
      let piece = pieces[i];
      if (piece) {
        let at = source.indexOf(piece, tail);
        if (at < 0 || at + piece.length > scope.end) {
          piece = piece.trimStart();
          at = piece ? source.indexOf(piece, tail) : tail;
        }
        if (at >= tail && at + piece.length <= scope.end) {
          if (start < 0) start = at;
          tail = at + piece.length;
        }
      }
      if (i < pieces.length - 1) {
        const nextLine = source.indexOf("\n", tail);
        if (nextLine >= tail && nextLine < scope.end) tail = nextLine + 1;
      }
    }
    scope.pos = tail;
    return { pos: start === -1 ? initial : start, end: tail };
  }
  function standalonePost(token, line, column) {
    const url = token.href;
    if (!/^https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:[a-z0-9_]+|i\/web)\/status\/\d+\/?(?:[?#][^\s]*)?$/i.test(url)) return false;
    if (readable(token.tokens) !== url) return false;
    const prefix = line.slice(0, column);
    const suffix = line.slice(column + token.raw.length);
    return /^(?:\s*(?:>|[-+*]\s|\d+[.)]\s))*\s*$/.test(prefix) && !suffix.trim();
  }
  function imageName(token) {
    const caption = token.tokens ? readable(token.tokens) : decodeText(token.text);
    if (caption.trim()) return caption;
    if (token.href.startsWith("data:")) return "◇";
    const file = token.href.split(/[?#]/, 1)[0].split(/[\\/]/).at(-1);
    try { return decodeURIComponent(file || "◇"); } catch { return file || "◇"; }
  }
  function imageEdit(token, source, start) {
    const raw = token.raw;
    if (!source.startsWith(raw, start)) return null;
    if (token.type === "wikiPicture") {
      const end = raw.search(/[|\]]/);
      return { start:start + 3, end:start + end, tokenStart:start, tokenEnd:start + raw.length, syntax:"wiki" };
    }
    if (!raw.startsWith("![")) return null;
    let depth = 1, at = 2;
    while (at < raw.length && depth) {
      const ch = raw[at++];
      if (ch === "\\") at++;
      else if (ch === "[") depth++;
      else if (ch === "]") depth--;
    }
    if (depth) return null;
    if (raw[at] !== "(") return { start:start + at, end:start + raw.length, syntax:"reference", title:token.title };
    while (/\s/.test(raw[++at] || ")")) { /* Skip whitespace before the destination. */ }
    const angled = raw[at] === "<";
    if (angled) at++;
    let end = at, nested = 0;
    for (; end < raw.length; end++) {
      const ch = raw[end];
      if (ch === "\\") end++;
      else if (angled && ch === ">") break;
      else if (!angled && ch === "(") nested++;
      else if (!angled && ch === ")" && nested-- === 0) break;
      else if (!angled && /\s/.test(ch)) break;
    }
    return { start:start + at, end:start + end, syntax:"url" };
  }
  function coverEdit(line, at) {
    const match = /^((?:cover|封面)\s*:\s*)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^#]*?)(\s+#.*|\s*)$/i.exec(line);
    if (!match || /^[>|][+-]?$/.test(match[2].trim())) return null;
    return { start:at + match[1].length, end:at + match[1].length + match[2].length, syntax:"yaml" };
  }
  function applyReferences(source, changes) {
    const pieces = [];
    let normalized = 0, original = source.startsWith("\uFEFF") ? 1 : 0, copied = 0;
    function advance(target) {
      while (normalized < target) { original += source.startsWith("\r\n", original) ? 2 : 1; normalized++; }
      return original;
    }
    for (const { edit, target, label, inline } of changes.sort((a,b) => a.edit.start - b.edit.start)) {
      let start = edit.start, end = edit.end, replacement = target;
      if (edit.syntax === "yaml") replacement = JSON.stringify(target);
      if (edit.syntax === "reference") replacement = "(" + target + (edit.title ? ' "' + edit.title.replace(/["\\]/g, "\\$&") + '"' : "") + ")";
      if (edit.syntax === "wiki" && inline) {
        start = edit.tokenStart; end = edit.tokenEnd;
        replacement = "![" + label.replace(/[[\]\\]/g, "\\$&") + "](" + target + ")";
      }
      if (start < normalized) throw new Error("Overlapping media references.");
      pieces.push(source.slice(copied, advance(start)), replacement);
      copied = advance(end);
    }
    pieces.push(source.slice(copied));
    return pieces.join("");
  }
  function repairSource(source, edit, path) {
    const target = path.replace(/[%\s?#()[\]<>"|\\]/gu, char =>
      Array.from(new TextEncoder().encode(char), byte => "%" + byte.toString(16).toUpperCase().padStart(2, "0")).join(""));
    return applyReferences(source, [{ edit, target }]);
  }
  function analyze(input, filename = "") {
    const source = String(input ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const lines = source.split("\n");
    const starts = [0];
    for (let i = 0; i < lines.length - 1; i++) starts.push(starts[i] + lines[i].length + 1);
    const meta = frontmatter(lines);
    const start = starts[meta.offsetLine] ?? source.length;
    const tokens = lexer().lexer(source.slice(start));
    const heading = tokens.find((token) => token.type === "heading" && token.depth === 1);
    const firstTitle = readable(heading?.tokens).trim();
    const title = meta.title || firstTitle || filename.split(/[\\/]/).at(-1).replace(/\.(?:md|markdown|mdown|txt)$/i, "") || "Markdown";
    const assets = [], outline = [], issues = [];
    if (meta.cover) assets.push({ kind: "cover", label: meta.cover, src: meta.cover, line: meta.coverLine,
      edit:coverEdit(lines[meta.coverLine - 1], starts[meta.coverLine - 1]) });

    function walk(list, scope) {
      for (const token of list) {
        const span = takeSpan(source, scope, token.raw);
        const line = lineNumber(starts, span.pos);
        token.previewLine = line;
        if (token.type === "heading") outline.push({ line, depth:token.depth, label:readable(token.tokens) });
        if (token.type === "link" && (!token.href || token.href === "#" || !/^(?:(?:https?|mailto|tel):|#)/i.test(token.href))) {
          issues.push({ line, key:!token.href || token.href === "#" ? "emptyLink" : "localLink", label:readable(token.tokens), href:token.href });
        }
        if (token.type === "table") {
          const rows = [token.header, ...token.rows].map((row) => row.map((cell) => readable(cell.tokens)));
          assets.push({ kind: "table", label: rows[0].filter(Boolean).join(" · ") || "▦", rows, line });
          [token.header, ...token.rows].forEach((row, r) => {
            const sourceLine = line - 1 + (r === 0 ? 0 : r + 1);
            const pos = Math.max(span.pos, starts[sourceLine] ?? span.end);
            const cells = { pos, end: Math.min(span.end, starts[sourceLine + 1] ?? source.length) };
            for (const cell of row) walk(cell.tokens || [], cells);
          });
        } else if (token.type === "code") {
          assets.push({ kind: "code", label: token.lang || token.text.split("\n", 1)[0] || "{}", line });
        } else if (token.type === "hr") {
          assets.push({ kind: "divider", label: "—", line });
        } else if (token.type === "image" || token.type === "wikiPicture") {
          token.studioMedia = assets.length;
          assets.push({ kind: "image", label: imageName(token), src: token.href, line, edit:imageEdit(token, source, span.pos) });
        } else if (token.type === "link" && standalonePost(token, lines[line - 1], span.pos - starts[line - 1])) {
          token.previewPost = true;
          assets.push({ kind: "post", label: token.href, src: token.href, line });
        } else if (token.items || token.tokens) {
          walk(token.items || token.tokens, span);
        }
      }
    }
    walk(tokens, { pos: start, end: source.length });
    return { title, assets, tokens, outline, issues, titleHeading: heading && (!meta.title || meta.title === firstTitle) ? heading : null };
  }

  function render(analysis, element, lang = "zh") {
    const doc = element.ownerDocument;
    const content = doc.createDocumentFragment();
    const en = lang === "en";
    function append(parent, name, value) {
      const node = doc.createElement(name);
      if (value !== undefined) node.textContent = value;
      parent.append(node);
      return node;
    }
    function marker(parent, kind, text, hint, media) {
      const node = append(parent, "span", text);
      node.className = "studio-preview-asset";
      node.dataset.kind = kind;
      if (media !== undefined) node.dataset.studioMedia = media;
      if (hint && !hint.startsWith("data:")) node.title = hint;
    }
    function draw(tokens, parent) {
      for (const token of tokens || []) {
        if (token === analysis.titleHeading) continue;
        switch (token.type) {
          case "def": case "space": break;
          case "heading": draw(token.tokens, append(parent, "h" + Math.max(2, Math.min(6, token.depth)))); break;
          case "paragraph": draw(token.tokens, append(parent, "p")); break;
          case "blockquote": draw(token.tokens, append(parent, "blockquote")); break;
          case "strong": case "em": case "del": draw(token.tokens, append(parent, token.type)); break;
          case "list": {
            const list = append(parent, token.ordered ? "ol" : "ul");
            if (token.ordered && Number.isInteger(token.start)) list.start = token.start;
            draw(token.items, list);
            break;
          }
          case "list_item": draw(token.tokens, append(parent, "li")); break;
          case "checkbox": parent.append(token.checked ? "☑ " : "☐ "); break;
          case "br": append(parent, "br"); break;
          case "hr": append(parent, "hr"); break;
          case "codespan": append(parent, "code", token.text); break;
          case "code": {
            const pre = append(parent, "pre");
            if (token.lang) pre.dataset.language = token.lang;
            append(pre, "code", token.text);
            break;
          }
          case "image": case "wikiPicture":
            marker(parent, "image", (en ? "Image · " : "配图 · ") + imageName(token), token.href, token.studioMedia);
            break;
          case "link": {
            if (token.previewPost) marker(parent, "post", (en ? "Post · " : "推文 · ") + token.href, token.href);
            else {
              const link = append(parent, "a");
              // The preview is passive, including when the destination is local or remote.
              link.title = token.href;
              draw(token.tokens, link);
            }
            break;
          }
          case "table": {
            const table = append(parent, "table");
            const head = append(table, "thead"), body = append(table, "tbody");
            [token.header, ...token.rows].forEach((row, i) => {
              const tr = append(i === 0 ? head : body, "tr");
              row.forEach((cell, col) => {
                const td = append(tr, i === 0 ? "th" : "td");
                const alignment = token.align[col];
                if (["left", "center", "right"].includes(alignment)) td.style.textAlign = alignment;
                draw(cell.tokens, td);
              });
            });
            break;
          }
          case "html": parent.append(token.text); break;
          default:
            if (token.tokens) draw(token.tokens, parent);
            else parent.append(decodeText(token.text || token.raw));
        }
      }
    }
    append(content, "h1", analysis.title);
    if (analysis.assets[0]?.kind === "cover") marker(content, "cover", en ? "Cover" : "封面", analysis.assets[0].src, 0);
    draw(analysis.tokens, content);
    element.replaceChildren(content);
  }
  return { analyze, render, repairSource, applyReferences };
})();
