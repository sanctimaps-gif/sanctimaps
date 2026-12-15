/**
 * Les insignes des paliers : une médaille par palier, qu'on collectionne.
 *
 * Trois métaux — bronze pour les cinq premiers paliers, argent pour les cinq
 * suivants, or pour les derniers — et, au centre, un symbole propre à chaque
 * palier, de la bougie du débutant à la couronne. Un insigne pas encore gagné
 * reste gris, avec un cadenas : on voit ce qui attend, et l'envie de rejouer
 * vient de là.
 */

const NS = 'http://www.w3.org/2000/svg';

// Un symbole par palier, dessiné dans un carré de 24 (traits et formes simples).
const SYMBOLES = [
  // 1 · la bougie
  '<path d="M12 3c1.6 2 1.6 3.4 0 4.6-1.6-1.2-1.6-2.6 0-4.6Z"/><rect x="9.5" y="9" width="5" height="11" rx="1"/><rect x="7" y="19.5" width="10" height="1.8" rx=".9"/>',
  // 2 · la coquille du pèlerin
  '<path d="M12 4 4 12c0 4.4 3.6 8 8 8s8-3.6 8-8L12 4Z" fill="none" stroke-width="1.8"/><path d="M12 4v16M12 4 7.5 18.5M12 4l4.5 14.5M12 4 5 15M12 4l7 11" fill="none" stroke-width="1.2"/>',
  // 3 · la clé
  '<circle cx="8" cy="8" r="4" fill="none" stroke-width="2"/><path d="m10.8 10.8 8.7 8.7M16 16.3l2-2M18.3 18.6l1.8-1.8" fill="none" stroke-width="2" stroke-linecap="round"/>',
  // 4 · le livre
  '<path d="M4 5.5c3-1 5.6-.6 8 1v13c-2.4-1.6-5-2-8-1v-13ZM20 5.5c-3-1-5.6-.6-8 1v13c2.4-1.6 5-2 8-1v-13Z" fill="none" stroke-width="1.8" stroke-linejoin="round"/>',
  // 5 · le lys
  '<path d="M12 3c-1.8 2.6-1.8 6 0 8.6 1.8-2.6 1.8-6 0-8.6ZM12 11.6c-2.6-3.4-6.4-3-7.6-1 2.6.2 4.6 1.6 5.6 4.2M12 11.6c2.6-3.4 6.4-3 7.6-1-2.6.2-4.6 1.6-5.6 4.2"/><path d="M12 11.6V21M9 21h6" fill="none" stroke-width="1.6" stroke-linecap="round"/>',
  // 6 · la colombe
  '<path d="M3 13c3.5-.5 6 .5 8 3 1.2-3.6 4.4-6 8.4-6.6L21 8l-1.6.4c-.6-1.7-2.4-2.6-4.2-2-1.6.6-2.4 2.2-2.2 3.8C10 8.4 6 9 3 13Zm9 3c-1.2 2.2-3.2 3.6-6 4 3.6.6 7.2-.6 9.2-3.4"/>',
  // 7 · la croix
  '<path d="M10.4 3h3.2v5.4H19v3.2h-5.4V21h-3.2v-9.4H5V8.4h5.4V3Z"/>',
  // 8 · le chapelet
  '<circle cx="12" cy="9" r="6" fill="none" stroke-width="1.4" stroke-dasharray="1.2 1.9" stroke-linecap="round"/><path d="M12 15v2.5" fill="none" stroke-width="1.4"/><path d="M11.1 17.5h1.8v1.6h1.6v1.6h-1.6V23h-1.8v-2.3H9.5v-1.6h1.6v-1.6Z"/>',
  // 9 · le calice
  '<path d="M6.5 4h11c0 4.6-2.4 7.6-5.5 8.2C8.9 11.6 6.5 8.6 6.5 4Z"/><path d="M12 12.2v5.6M8 20.5c0-1.6 1.8-2.7 4-2.7s4 1.1 4 2.7H8Z"/><circle cx="12" cy="2.4" r="1.4"/>',
  // 10 · la cloche
  '<path d="M12 3.5c-3.4 0-5.6 2.6-5.6 6.2v4.4L4.5 17h15l-1.9-2.9V9.7c0-3.6-2.2-6.2-5.6-6.2Z"/><circle cx="12" cy="19.4" r="1.8"/>',
  // 11 · l'étoile
  '<path d="m12 2.6 2.7 6.2 6.7.6-5.1 4.4 1.5 6.6L12 16.9l-5.8 3.5 1.5-6.6-5.1-4.4 6.7-.6L12 2.6Z"/>',
  // 12 · l'ostensoir
  '<circle cx="12" cy="9" r="3.2"/><path d="M12 2v2.4M12 13.6V16M5 9h2.4M16.6 9H19M7 4l1.7 1.7M15.3 12.3 17 14M17 4l-1.7 1.7M8.7 12.3 7 14" fill="none" stroke-width="1.5" stroke-linecap="round"/><path d="M12 16v3.4M8.5 21.5c0-1.4 1.6-2.3 3.5-2.3s3.5.9 3.5 2.3h-7Z"/>',
  // 13 · l'église
  '<path d="M12 2.5v3M10.6 3.8h2.8" fill="none" stroke-width="1.4" stroke-linecap="round"/><path d="M12 6.2 7.5 10v3.2L3.5 16v5h17v-5l-4-2.8V10L12 6.2Zm-1.4 14.8v-3.4a1.4 1.4 0 0 1 2.8 0V21h-2.8Z"/>',
  // 14 · l'auréole
  '<ellipse cx="12" cy="6" rx="7" ry="2.4" fill="none" stroke-width="1.8"/><circle cx="12" cy="12.6" r="3.4"/><path d="M5.5 21.5c.6-3.6 3.2-5.6 6.5-5.6s5.9 2 6.5 5.6h-13Z"/>',
  // 15 · la couronne
  '<path d="M3.5 8.5 7.6 12 12 5l4.4 7 4.1-3.5-1.8 9.5H5.3L3.5 8.5Z"/><rect x="5.3" y="19.2" width="13.4" height="2.2" rx="1.1"/><circle cx="12" cy="4" r="1.3"/><circle cx="3.5" cy="8" r="1.1"/><circle cx="20.5" cy="8" r="1.1"/>',
];

/** Le métal d'un palier : bronze, argent, or. */
export function metalDe(index) {
  if (index >= 10) return { nom: 'or', clair: '#f6dd8a', fonce: '#b8871d', trait: '#7a560c' };
  if (index >= 5) return { nom: 'argent', clair: '#eef1f4', fonce: '#8e99a4', trait: '#4f5963' };
  return { nom: 'bronze', clair: '#f0c493', fonce: '#a8673a', trait: '#6b3d1d' };
}

let compteur = 0;

/**
 * L'insigne du palier ``index`` (0 pour le premier), en SVG.
 * ``gagne`` : en couleur ; sinon gris, avec un cadenas.
 */
export function insigneSvg(index, { gagne = true, taille = 64, titre = '' } = {}) {
  const m = metalDe(index);
  const id = `insigne-${(compteur += 1)}`;
  const clair = gagne ? m.clair : '#e7e3dc';
  const fonce = gagne ? m.fonce : '#b9b3a8';
  const trait = gagne ? m.trait : '#9b9488';
  const symbole = SYMBOLES[index % SYMBOLES.length];
  // Le dernier tiers porte des lauriers autour de la médaille.
  const feuille = (deg) => {
    const r = (deg * Math.PI) / 180;
    const x = (32 + 28.5 * Math.cos(r)).toFixed(1);
    const y = (38 + 28.5 * Math.sin(r)).toFixed(1);
    return `<ellipse cx="${x}" cy="${y}" rx="2.1" ry="4.3" transform="rotate(${deg} ${x} ${y})"/>`;
  };
  const lauriers = index >= 10
    ? [...[100, 118, 136, 154, 172, 190], ...[80, 62, 44, 26, 8, -10]].map(feuille).join('')
    : '';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 68');
  svg.setAttribute('width', String(taille));
  svg.setAttribute('height', String(Math.round(taille * 68 / 64)));
  svg.setAttribute('class', `insigne insigne--${m.nom}${gagne ? '' : ' is-verrouille'}`);
  svg.setAttribute('role', 'img');
  if (titre) svg.setAttribute('aria-label', titre);
  svg.innerHTML = `
<defs>
  <linearGradient id="${id}-m" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${clair}"/><stop offset=".55" stop-color="${fonce}"/><stop offset="1" stop-color="${clair}"/>
  </linearGradient>
  <radialGradient id="${id}-c" cx=".35" cy=".3" r=".8">
    <stop offset="0" stop-color="#fff" stop-opacity="${gagne ? '.55' : '.3'}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </radialGradient>
</defs>
<path d="M22 2h8l2 10-6 4ZM42 2h-8l-2 10 6 4Z" fill="${gagne ? '#a3263a' : '#c9c3b8'}"/>
<g fill="${gagne ? (index >= 10 ? '#7d9b4a' : 'none') : '#cfc9bd'}">${lauriers}</g>
<circle cx="32" cy="38" r="24" fill="url(#${id}-m)" stroke="${trait}" stroke-width="1.6"/>
<circle cx="32" cy="38" r="18.5" fill="none" stroke="${trait}" stroke-opacity=".45" stroke-width="1" stroke-dasharray="${index >= 5 ? '2 2' : '0'}"/>
<circle cx="32" cy="38" r="24" fill="url(#${id}-c)"/>
<g transform="translate(18.2 24.2) scale(1.15)" fill="${trait}" stroke="${trait}" stroke-width="0" opacity="${gagne ? '1' : '.55'}">${symbole}</g>
${gagne ? '' : `<g transform="translate(40 46)"><circle r="8.5" fill="#fffaf2" stroke="#9b9488" stroke-width="1.2"/><rect x="-4" y="-1.5" width="8" height="6.5" rx="1.2" fill="#8a8377"/><path d="M-2.6-1.5v-2a2.6 2.6 0 0 1 5.2 0v2" fill="none" stroke="#8a8377" stroke-width="1.5"/></g>`}`;
  return svg;
}
