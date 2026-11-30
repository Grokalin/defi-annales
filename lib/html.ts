// Les énoncés peuvent contenir un peu de mise en forme (<b>, <i>…).
// On échappe tout, puis on réautorise uniquement ces balises, sans attributs.
const ALLOWED = ['b', 'i', 'em', 'strong', 'br', 'sub', 'sup'];

export function safeHtml(input: string | null | undefined): { __html: string } {
  const escaped = (input ?? '')
    .replace(/&(?!(amp|lt|gt|quot|#39|nbsp);)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const re = new RegExp(`&lt;(/?)(${ALLOWED.join('|')})\\s*/?&gt;`, 'gi');
  return { __html: escaped.replace(re, (_m, slash, tag) => `<${slash}${tag.toLowerCase()}>`) };
}
