/* HTML des flashcards : nettoyage (balises de mise en forme seulement) et images stockées sur R2.
   Dans la base, une image s'écrit <img src="r2:fc/…">. À l'affichage, on remplace ce chemin
   par un lien temporaire et on garde le chemin d'origine dans data-src. */

const KEEP = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'br', 'p', 'div', 'span', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'h1', 'h2', 'h3', 'h4', 'img', 'code', 'pre', 'blockquote', 'mark', 'small']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'svg', 'math', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'template', 'noscript', 'title', 'head']);
const STYLE = /^(color|background-color|font-weight|font-style|text-decoration|text-decoration-line|text-align)$/i;

function cleanStyle(s: string) {
  return s.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
    const i = d.indexOf(':');
    if (i < 0) return null;
    const k = d.slice(0, i).trim(), v = d.slice(i + 1).trim();
    if (!STYLE.test(k) || /url\(|expression|javascript:|[<>]/i.test(v)) return null;
    return `${k.toLowerCase()}:${v}`;
  }).filter(Boolean).join(';');
}

/**
 * Nettoie un fragment HTML. `img` reçoit chaque image et renvoie le chemin à garder (« r2:… ») ou null pour la retirer.
 * Par défaut : data-src, puis src, gardés seulement s'ils commencent par « r2: ».
 */
export function cleanHtml(html: string, img?: (el: Element) => string | null): string {
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const pickImg = img ?? ((el: Element) => {
    const p = el.getAttribute('data-src') || el.getAttribute('src') || '';
    return p.startsWith('r2:') ? p : null;
  });
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (DROP.has(tag)) { child.remove(); continue; }
      walk(child);
      if (tag === 'font') {
        // <font color="…"> → <span style="color:…">
        const span = doc.createElement('span');
        const c = child.getAttribute('color');
        if (c && /^[#a-z0-9(),.\s%]+$/i.test(c)) span.setAttribute('style', `color:${c}`);
        while (child.firstChild) span.appendChild(child.firstChild);
        child.replaceWith(span);
        continue;
      }
      if (!KEEP.has(tag)) { child.replaceWith(...Array.from(child.childNodes)); continue; }
      if (tag === 'img') {
        const p = pickImg(child);
        if (!p) { child.remove(); continue; }
        for (const a of Array.from(child.attributes)) child.removeAttribute(a.name);
        child.setAttribute('src', p);
        child.setAttribute('alt', '');
        continue;
      }
      for (const a of Array.from(child.attributes)) {
        const n = a.name.toLowerCase();
        if (n === 'style') { const s = cleanStyle(a.value); if (s) child.setAttribute('style', s); else child.removeAttribute(n); }
        else if (n === 'class' && /^cz$/.test(a.value.trim())) continue;
        else if ((n === 'colspan' || n === 'rowspan') && /^\d{1,2}$/.test(a.value)) continue;
        else child.removeAttribute(a.name);
      }
    }
  };
  walk(doc.body);
  // retours à la ligne superflus en fin de carte
  return doc.body.innerHTML.replace(/(<br\s*\/?>\s*)+$/i, '').trim();
}

/** Chemins « r2:… » des images d'un fragment. */
export function r2Paths(...html: (string | null | undefined)[]) {
  const out = new Set<string>();
  for (const h of html) for (const m of (h ?? '').matchAll(/\b(?:src|data-src)="(r2:[^"]+)"/g)) out.add(m[1]);
  return [...out];
}

/** Prépare l'affichage : chaque image « r2:… » reçoit son lien temporaire. */
export function withUrls(html: string, urls: Record<string, string>) {
  return html.replace(/<img\b([^>]*?)\bsrc="(r2:[^"]+)"([^>]*)>/g, (_m, a, p, b) => {
    const u = urls[p];
    return u ? `<img${a}src="${u.replace(/&/g, '&amp;').replace(/"/g, '%22')}" data-src="${p}"${b}>` : `<img${a}data-src="${p}" alt="image indisponible"${b}>`;
  });
}

/** Texte brut (aperçus, listes). */
export function plain(html: string) {
  return (html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(div|p|li|tr|h\d)>/gi, ' ').replace(/<img\b[^>]*>/gi, ' [image] ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

/** Texte saisi au clavier → HTML (échappé, retours à la ligne gardés). */
export function textToHtml(t: string) {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}
