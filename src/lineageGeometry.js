// Shared geometry for lineage layout (world units) and DOM cards.
// NODE values are injected as CSS custom properties on .lnPage by lineageView.
export const NODE={w:216,h:78,slimH:60}
export const COLUMN=304
export const ROW=108
export const PORT_GAP=4
export const TONES=Object.fromEntries(['up','down','sql','mid','use','hot'].map(k=>[k,'var(--tone-'+k+')']))
