/**
 * A page whose two long sections sit in separate nested containers, as on aws.amazon.com.
 * Readability keeps only one of them.
 */
export function splitSectionsPage(options: { main: boolean }): string {
  const paragraph = (name: string) =>
    `<p>${`${name} describes one obligation of the agreement, with conditions, exceptions, and limits. `.repeat(6)}</p>`;
  const section = (name: string) =>
    `<div class="row"><div class="cell"><div class="box"><h2>${name}</h2>${paragraph(name).repeat(5)}</div><span>x</span></div><span>y</span></div>`;
  const content = `<div class="grid">${section("Section one")}<div class="ad">Ad</div>${section("Section two")}</div>`;
  const wrapped = options.main ? `<main>${content}</main>` : `<div>${content}</div>`;
  return `<!doctype html><html><head><title>Agreement</title></head><body><nav><a href="/">Home</a></nav>${wrapped}</body></html>`;
}
