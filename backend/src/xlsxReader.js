// Minimal, dependency-light .xlsx reader (first worksheet) – handles shared / inline strings and numeric cells.
import { unzipSync, strFromU8 } from 'fflate'

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&')
const textOf = (xml) => { let out = '', m; const re = /<t[^>]*>([\s\S]*?)<\/t>/g; while ((m = re.exec(xml))) out += m[1]; return unesc(out) }
const colIndex = (ref) => { let n = 0; for (const ch of ref.match(/^[A-Z]+/)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }

export function readXlsx(buffer, { sheetName } = {}) {
  const files = unzipSync(new Uint8Array(buffer), { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) })
  const get = (n) => (files[n] ? strFromU8(files[n]) : null)
  const wb = get('xl/workbook.xml')
  if (!wb) throw new Error('Not a valid .xlsx file')
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: unesc(/name="([^"]*)"/.exec(m[0])[1]), rid: /r:id="([^"]*)"/.exec(m[0])[1] }))
  const rels = Object.fromEntries([...(get('xl/_rels/workbook.xml.rels') || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/Id="([^"]*)"/.exec(m[0])[1], /Target="([^"]*)"/.exec(m[0])[1]]))
  const sh = sheetName ? sheets.find((s) => s.name === sheetName) : sheets[0]
  if (!sh) throw new Error('Worksheet not found')
  const target = rels[sh.rid].replace(/^\/?(xl\/)?/, 'xl/')
  const xml = get(target)
  const sst = []
  const ssx = get('xl/sharedStrings.xml')
  if (ssx) for (const m of ssx.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) sst.push(textOf(m[1]))
  const rows = []
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+\d+)"/.exec(cm[1]); if (!ref || cm[2] == null) continue
      const t = /t="([^"]*)"/.exec(cm[1])?.[1]
      const v = /<v>([\s\S]*?)<\/v>/.exec(cm[2])?.[1]
      let val = null
      if (t === 'inlineStr') val = textOf(cm[2])
      else if (v != null) val = t === 's' ? sst[+v] : unesc(v)
      row[colIndex(ref[1])] = val
    }
    rows.push(row)
  }
  return { sheets: sheets.map((s) => s.name), sheet: sh.name, rows }
}
