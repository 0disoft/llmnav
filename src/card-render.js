/* llmnav/1 module
id=llmnav.index.render
role=Render semantic card text for catalogs and compact source locations for navigation.
owns=semantic card lines|compact card locations|signature display
excludes=cache generation|source parsing|query ranking
search=render semantic card|compact card text|location display
stability=contract
*/

export function renderSemanticCard(card) {
  const lines = [`@${card.id}`, `role ${card.role}`];
  if (card.owns?.length) lines.push(`owns ${card.owns.join(", ")}`);
  if (card.excludes?.length) lines.push(`excludes ${card.excludes.join(", ")}`);
  if (card.invariant?.length) lines.push(`invariant ${card.invariant.join(" ")}`);
  if (card.effect?.length) lines.push(`effect ${card.effect.join(", ")}`);
  if (card.risk?.length) lines.push(`risk ${card.risk.join(", ")}`);
  if (card.rel?.length) lines.push(`rel ${card.rel.join(", ")}`);
  return lines.join("\n");
}

export function renderCompactCard(card) {
  const lines = renderSemanticCard(card).split("\n");
  const location = card.location;
  if (location) {
    const symbol = location.symbol ? `#${location.symbol}` : "";
    lines.push(`loc ${location.path}${symbol}:${location.declarationLine ?? location.startLine}`);
    if (location.signature) lines.push(`sig ${location.signature}`);
  }
  return lines.join("\n");
}
