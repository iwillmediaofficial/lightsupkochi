import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '../../../lib/supabase';
import { slugify } from '../../../lib/images';
import { Modal, useToast } from '../ui';

const COLUMNS = ['slug', 'name', 'category', 'brand', 'short_description', 'description', 'day_rate', 'hourly_rate', 'deposit', 'min_hours', 'tags', 'is_published', 'is_featured', 'image_url', 'units'] as const;
type Row = Record<(typeof COLUMNS)[number], string>;

/* --------------------------------------------------------------- CSV utils */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const esc = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(esc).join(',')).join('\r\n');

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* --------------------------------------------------------------- component */

export default function CsvTools() {
  const toast = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [present, setPresent] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  async function exportCsv() {
    setBusy('Exporting…');
    try {
      const all: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase().from('products')
          .select('slug, name, brand, short_description, description, day_rate, hourly_rate, deposit, min_hours, tags, is_published, is_featured, category:categories(name), product_images(url, sort_order), product_units(status)')
          .order('sort_order').order('name').range(from, from + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) break;
      }
      const lines = [COLUMNS as unknown as string[], ...all.map((p) => [
        p.slug, p.name, p.category?.name ?? '', p.brand ?? '', p.short_description ?? '', p.description ?? '',
        p.day_rate, p.hourly_rate ?? '', p.deposit, p.min_hours ?? '', (p.tags ?? []).join(', '), p.is_published, p.is_featured,
        [...p.product_images].sort((a: any, b: any) => a.sort_order - b.sort_order).find((i: any) => i.url)?.url ?? '',
        p.product_units.filter((u: any) => u.status !== 'retired').length,
      ])];
      download(`lights-up-kochi-products-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(lines));
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setBusy(null);
    }
  }

  function template() {
    download('products-template.csv', toCsv([
      COLUMNS as unknown as string[],
      ['sony-fx3', 'Sony FX3', 'Cinema', 'Sony', 'Full-frame cinema camera', 'Includes 2 batteries and charger', 3500, '', 5000, 4, 'sony e-mount, 4k', 'true', 'false', '', 2],
    ]));
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const grid = parseCsv(await file.text());
    if (grid.length < 2) { setErrors(['The file has no data rows.']); return; }
    const head = grid[0].map((h) => h.trim().toLowerCase());
    const missing = ['name', 'day_rate'].filter((c) => !head.includes(c));
    if (missing.length) { setErrors([`Missing column(s): ${missing.join(', ')}`]); setRows([]); return; }
    setPresent(['slug', ...COLUMNS.filter((c) => c !== 'slug' && head.includes(c))]);
    const errs: string[] = [];
    const seen = new Set<string>();
    const out: Row[] = grid.slice(1).map((cells, i) => {
      const r = Object.fromEntries(COLUMNS.map((c) => [c, (cells[head.indexOf(c)] ?? '').trim()])) as Row;
      if (!r.slug) r.slug = slugify(r.name);
      const line = i + 2;
      if (!r.name) errs.push(`Row ${line}: name is empty`);
      if (r.day_rate === '' || isNaN(Number(r.day_rate))) errs.push(`Row ${line}: day_rate must be a number`);
      for (const n of ['hourly_rate', 'deposit', 'min_hours', 'units'] as const) if (r[n] !== '' && isNaN(Number(r[n]))) errs.push(`Row ${line}: ${n} must be a number`);
      if (r.slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.slug)) errs.push(`Row ${line}: slug “${r.slug}” can only use a–z, 0–9 and dashes`);
      if (seen.has(r.slug)) errs.push(`Row ${line}: slug “${r.slug}” appears twice`);
      seen.add(r.slug);
      return r;
    });
    setErrors(errs);
    setRows(out);
  }

  async function runImport() {
    const bool = (v: string, d: boolean) => (v === '' ? d : /^(true|yes|1|y)$/i.test(v));
    // Only send columns that exist in the file, so missing columns never overwrite saved data.
    const payload = rows.map((r) => {
      const o: Record<string, unknown> = {};
      for (const c of present) o[c] = r[c as keyof Row];
      if ('is_published' in o) o.is_published = bool(r.is_published, true);
      if ('is_featured' in o) o.is_featured = bool(r.is_featured, false);
      if ('tags' in o) o.tags = r.tags.split(',').map((t) => t.trim()).filter(Boolean);
      return o;
    });
    const totals = { created: 0, updated: 0, units_added: 0 };
    try {
      for (let i = 0; i < payload.length; i += 100) {
        setBusy(`Importing ${Math.min(i + 100, payload.length)} of ${payload.length}…`);
        const { data, error } = await supabase().rpc('import_products', { p_rows: payload.slice(i, i + 100) });
        if (error) throw error;
        totals.created += data.created; totals.updated += data.updated; totals.units_added += data.units_added;
      }
      toast(`Imported: ${totals.created} new, ${totals.updated} updated, ${totals.units_added} units added`);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['categories'] });
      setOpen(false);
      setRows([]);
    } catch (e) {
      toast(friendlyError(e), false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <button className="btn-outline" onClick={exportCsv} disabled={!!busy}>Export CSV</button>
      <button className="btn-outline" onClick={() => { setOpen(true); setRows([]); setErrors([]); }}>Import CSV</button>
      {open && (
        <Modal title="Import products from CSV" onClose={() => !busy && setOpen(false)} wide>
          <div className="space-y-4 text-sm">
            <p className="text-dim">Rows are matched by <b>slug</b>: existing products are updated (only the columns in your file are changed), new ones created. Categories are created if new. <b>units</b> = how many units you own (missing ones are added with new asset tags). Max 500 rows per file.</p>
            <div className="flex flex-wrap gap-2">
              <button className="btn-ghost btn-sm" onClick={template}>Download template</button>
              <label className="btn-dark btn-sm cursor-pointer">Choose CSV file<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
            </div>
            {errors.length > 0 && (
              <div className="rounded-xl bg-bad/10 text-bad p-3 max-h-40 overflow-y-auto">
                <p className="font-bold">Fix these before importing:</p>
                <ul className="list-disc pl-5">{errors.slice(0, 30).map((e) => <li key={e}>{e}</li>)}</ul>
              </div>
            )}
            {rows.length > 0 && (
              <>
                <div className="overflow-x-auto max-h-72 border border-line rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-soft sticky top-0"><tr>{['slug', 'name', 'category', 'day_rate', 'deposit', 'units'].map((c) => <th key={c} className="px-3 py-2 text-left">{c}</th>)}</tr></thead>
                    <tbody className="divide-y divide-line">
                      {rows.slice(0, 200).map((r, i) => <tr key={i}>{(['slug', 'name', 'category', 'day_rate', 'deposit', 'units'] as const).map((c) => <td key={c} className="px-3 py-1.5">{r[c]}</td>)}</tr>)}
                    </tbody>
                  </table>
                </div>
                <button className="btn-primary w-full" disabled={!!busy || errors.length > 0 || rows.length > 500} onClick={runImport}>
                  {busy ?? `Import ${rows.length} products`}
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
