/**
 * Our own ABLLS-R skills grid drawing (server-rendered SVG), like the VB-MAPP Milestones grid:
 * section letters and names, item codes, and boxes only (never item wording). Each item has one
 * box per point; a box is filled in the color of the first administration that reached it, as on
 * the paper grid, so progress between administrations shows as a new color stacked on the old.
 */
import { ADMIN_COLORS } from "../vbmapp/grid-svg";
import type { AbllsLayout } from "./codes";

export type GridSvgScore = { code: string; admin: number; value: number };

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderAbllsGridSvg(
  layout: Pick<AbllsLayout, "sections">,
  scores: GridSvgScore[],
  legend: { admin: number; label: string }[] = [],
): string {
  const box = 8;
  const row = 10;
  const codeW = 24;
  const colW = codeW + 4 * box + 12;
  const left = 8;
  const bands = [layout.sections.slice(0, 9), layout.sections.slice(9, 18), layout.sections.slice(18)].filter(
    (b) => b.length,
  );
  const byCode = new Map<string, Map<number, number>>();
  for (const s of scores) {
    const m = byCode.get(s.code) ?? new Map<number, number>();
    m.set(s.admin, s.value);
    byCode.set(s.code, m);
  }
  const admins = [...new Set(scores.map((s) => s.admin))].sort((a, b) => a - b);
  const parts: string[] = [];
  let y = 8;
  for (const band of bands) {
    const height = Math.max(...band.map((s) => s.max.length));
    const foot = y + height * row;
    band.forEach((s, k) => {
      const x0 = left + k * colW;
      s.max.forEach((m, i) => {
        const code = `${s.letter}${i + 1}`;
        const yy = foot - (i + 1) * row;
        parts.push(
          `<text x="${x0 + codeW - 3}" y="${yy + box}" font-size="7" text-anchor="end">${code}</text>`,
        );
        const got = byCode.get(code);
        const w = (4 * box) / m;
        for (let b = 0; b < m; b++) {
          // The first administration whose score reaches this box colors it.
          const first = got ? admins.find((a) => (got.get(a) ?? -1) > b) : undefined;
          const fill = first === undefined ? "#fff" : ADMIN_COLORS[(first - 1) % ADMIN_COLORS.length];
          parts.push(
            `<rect x="${x0 + codeW + b * w}" y="${yy}" width="${w}" height="${box}" fill="${fill}" stroke="#94a3b8" stroke-width="0.6"${first !== undefined ? ` data-code="${code}" data-admin="${first}"` : ""}/>`,
          );
        }
      });
      parts.push(
        `<text x="${x0}" y="${foot + 10}" font-size="8" font-weight="bold">${s.letter}</text><text x="${x0 + 9}" y="${foot + 10}" font-size="7">${esc(s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name)}</text>`,
      );
    });
    y = foot + 22;
  }
  let lx = left;
  for (const l of legend) {
    const color = ADMIN_COLORS[(l.admin - 1) % ADMIN_COLORS.length];
    parts.push(`<rect x="${lx}" y="${y}" width="10" height="10" fill="${color}"/>`);
    parts.push(`<text x="${lx + 14}" y="${y + 9}" font-size="9">${esc(l.label)}</text>`);
    lx += 170;
  }
  const width = left + 9 * colW;
  const height = y + (legend.length ? 18 : 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="ABLLS-R skills grid">${parts.join("")}</svg>`;
}
