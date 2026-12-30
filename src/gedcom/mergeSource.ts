/**
 * Carries the raw GEDCOM records over when people or trees are merged, so tags this app does not show (sources,
 * residences, vendor tags) survive. Values the app does show are written by exportGedcom from the reviewed tree.
 */
import { child, node, parseGedcomText, serializeGedcom, type GedNode } from './ast';
import type { TreeDoc } from '../model/types';
import { freshFile, linkToFamilies } from './gedcom';

/** Shown in the app (first occurrence): the review decides about these. */
const REVIEWED = new Set(['NAME', 'SEX', 'BIRT', 'DEAT', 'OCCU', 'NOTE', 'RELI', 'EDUC', 'NATI', '_NIK', 'MARR', 'DIV']);
const REVIEWED_PARTS = new Set(['DATE', 'PLAC', 'GIVN', 'SURN', '_MARNM', 'CONT', 'CONC']);
/** Bookkeeping of one file; the surviving record keeps its own. */
const OWN = new Set(['_UID', 'UID', 'RIN', 'CHAN', '_UPD', 'HUSB', 'WIFE', 'CHIL', '_PRIM']);

const key = (n: GedNode, depth = 0): string =>
  [`${depth} ${n.xref ?? ''} ${n.tag} ${n.value}`, ...n.children.filter((c) => c.level !== -1).map((c) => key(c, depth + 1))].join('\n');
const pointer = (v: string) => /^@([^@]+)@$/.exec(v.trim())?.[1];

export interface SourceMerge {
  /** Record numbers of the other tree -> numbers in this one. */
  persons: Map<string, string>;
  families: Map<string, string>;
  /** Both are the same file: records inside one tree are merged. */
  same?: boolean;
  /** The merged tree: who belongs to which family. */
  doc: TreeDoc;
}

export function mergeGedcomSource(mine: string | undefined, theirs: string | undefined, map: SourceMerge): string | undefined {
  if (!theirs) return mine;
  const a = parseGedcomText(mine ?? serializeGedcom(freshFile()));
  const b = parseGedcomText(theirs);
  const records = new Map(a.records.filter((r) => r.xref).map((r) => [r.xref!, r]));
  const taken = new Set([...records.keys(), ...map.persons.values(), ...map.families.values()]);
  const rename = new Map([...map.persons, ...map.families]);
  const isRecord = (r: GedNode) => r.tag === 'INDI' || r.tag === 'FAM';
  /** Notes and sources that only people or families left out of the merge refer to: they stay out as well. */
  const onlyForSkipped = () => {
    const others = new Map(b.records.filter((r) => r.xref && !isRecord(r)).map((r) => [r.xref!, r]));
    const reach = (from: GedNode[]) => {
      const found = new Set<string>();
      const visit = (n: GedNode) => {
        const p = pointer(n.value);
        if (p && others.has(p) && !found.has(p)) {
          found.add(p);
          visit(others.get(p)!);
        }
        n.children.forEach(visit);
      };
      from.forEach(visit);
      return found;
    };
    const skipped = (r: GedNode) => isRecord(r) && !(r.tag === 'INDI' ? map.persons : map.families).has(r.xref ?? '');
    const kept = reach(b.records.filter((r) => !r.xref || (isRecord(r) && !skipped(r))));
    return new Set([...reach(b.records.filter(skipped))].filter((x) => !kept.has(x)));
  };
  const leftOut = map.same ? new Set<string>() : onlyForSkipped();
  const shared = map.same ? [] : b.records.filter((r) => r.xref && !isRecord(r) && !leftOut.has(r.xref));
  const added: GedNode[] = [];
  for (const r of shared) {
    const x = r.xref!;
    const have = records.get(x);
    if (have && key(have) === key(r)) rename.set(x, x);
    else {
      let to = x;
      for (let n = 1; taken.has(to); n++) to = `${x}M${n}`;
      taken.add(to);
      rename.set(x, to);
      added.push(r);
    }
  }
  const ownRecords = new Set(b.records.filter(isRecord).map((r) => r.xref));
  /** A copy with this file's record numbers; undefined when it points at someone who was left out. */
  const adopt = (n: GedNode): GedNode | undefined => {
    if (n.level === -1) return undefined;
    const p = pointer(n.value);
    const to = p === undefined ? undefined : rename.get(p) ?? (map.same ? p : undefined);
    if (p !== undefined && to === undefined && ownRecords.has(p)) return undefined;
    const xref = n.xref && (rename.get(n.xref) ?? n.xref);
    const value = to === undefined ? n.value : `@${to}@`;
    const copy: GedNode = { ...n, xref, value, eol: undefined, children: n.children.map(adopt).filter((c): c is GedNode => !!c) };
    if (xref !== n.xref || value !== n.value) copy.raw = undefined;
    return copy;
  };
  const addMissing = (to: GedNode, extras: GedNode[]) => {
    const have = new Set(to.children.map((c) => key(c)));
    for (const c of extras) if (!have.has(key(c))) to.children.push(c);
  };
  const merge = (to: GedNode, from: GedNode) => {
    const seen = new Set<string>();
    for (const c of from.children) {
      if (OWN.has(c.tag)) continue;
      const first = REVIEWED.has(c.tag) && !seen.has(c.tag);
      seen.add(c.tag);
      const mineToo = first ? child(to, c.tag) : undefined;
      if (mineToo) addMissing(mineToo, c.children.filter((x) => !REVIEWED_PARTS.has(x.tag)));
      // A second photo must not take over as the main one.
      else addMissing(to, [c.tag === 'OBJE' ? { ...c, children: c.children.filter((x) => x.tag !== '_PRIM') } : c]);
    }
  };
  for (const r of b.records) {
    if (!r.xref || !isRecord(r)) continue;
    const target = (r.tag === 'INDI' ? map.persons : map.families).get(r.xref);
    if (!target) continue;
    const copy = adopt(r)!;
    const have = records.get(target);
    if (have) {
      if (map.same && target === r.xref) continue;
      merge(have, copy);
    } else {
      added.push(copy);
      records.set(target, copy);
    }
    if (r.tag === 'INDI') linkToFamilies(map.doc, target, records.get(target)!);
  }
  const trailer = a.records.findIndex((r) => r.tag === 'TRLR');
  const at = trailer < 0 ? a.records.length : trailer;
  a.records.splice(at, 0, ...added.map((r) => (isRecord(r) ? r : adopt(r)!)));
  if (trailer < 0) a.records.push(node('TRLR'));
  return serializeGedcom(a);
}
