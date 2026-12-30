#!/usr/bin/env bash
# pdf_inventory.sh — checks every WRD bulletin PDF in dam_pdf/ and writes pdf_inventory.txt
# Usage:  bash pdf_inventory.sh                (put this file in the repo root)
#         bash pdf_inventory.sh /path/to/repo  (or give the repo folder)
set -u

REPO="${1:-$(dirname "$(readlink -f "$0")")}"
cd "$REPO" 2>/dev/null || { echo "ERROR: cannot open folder: $REPO"; exit 1; }

if [ ! -d dam_pdf ] || [ ! -d scraper ]; then
  echo "ERROR: run this from the repo folder (the one that contains dam_pdf/ and scraper/)."
  echo "Current folder: $(pwd)"
  echo "Tip: bash pdf_inventory.sh /home/parth/SY/DBMS/CP"
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 not found."; exit 1
fi
if ! command -v pdftotext >/dev/null 2>&1; then
  echo "ERROR: pdftotext not found. Install it with:  sudo apt install poppler-utils"; exit 1
fi

echo "Repo: $(pwd)"
echo "Reading all PDFs (takes a few minutes)..."

python3 - <<'PYEOF' | tee pdf_inventory.txt
import glob, os, re, sys, subprocess, datetime as dt, collections
sys.path.insert(0, 'scraper')
try:
    import pdf_parser_v2 as P
    LOOKUP = P.load_dam_lookup()
except Exception as e:
    P = None; LOOKUP = None; print("NOTE: parser v2 not usable here:", e)

ROW = re.compile(r'^\s*\d+\s+.+?\s+\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2}\s*[AaPp][Mm]\s')
HDR = re.compile(r'Status\s+as\s+on\s+Date\s*:\s*(\d{2})/(\d{2})/(\d{4})', re.I)

def groups(dates):
    dates = sorted(dates); out = []; i = 0
    while i < len(dates):
        j = i
        while j + 1 < len(dates) and (dates[j+1] - dates[j]).days == 1: j += 1
        out.append(dates[i:j+1]); i = j + 1
    return out

def ranges(dates):
    return [str(g[0]) if len(g) == 1 else f"{g[0]}..{g[-1]}" for g in groups(dates)]

files = sorted(glob.glob('dam_pdf/**/*.pdf', recursive=True))
print(f"PDF files found under dam_pdf/: {len(files)}")
if not files:
    sys.exit("No PDFs found. Run this from the repo root (the folder that contains dam_pdf/).")

have = {}; problems = []; hdr_mismatch = []
rows_regex = {}; rows_parser = {}; stale = {}; unmatched = collections.Counter(); unm_dates = collections.defaultdict(list)
for k, p in enumerate(files, 1):
    m = re.search(r'(\d{2})-(\d{2})-(\d{4})\.pdf$', p)
    if not m:
        problems.append((p, 'unexpected file name')); continue
    fd = dt.date(int(m[3]), int(m[2]), int(m[1])); have[fd] = p
    r = subprocess.run(['pdftotext', '-layout', p, '-'], capture_output=True, text=True, encoding='utf-8', errors='replace')
    txt = r.stdout
    if r.returncode != 0 or not txt.strip():
        problems.append((p, f'unreadable or empty text (size {os.path.getsize(p)} bytes)')); continue
    h = HDR.search(txt[:3000])
    hd = dt.date(int(h[3]), int(h[2]), int(h[1])) if h else None
    if hd != fd: hdr_mismatch.append((fd, hd))
    lines = [l for l in txt.split('\n') if ROW.match(l)]
    rows_regex[fd] = len(lines)
    st = 0
    for l in lines:
        d = re.search(r'(\d{2})/(\d{2})/(\d{4})', l)
        if d and hd and dt.date(int(d[3]), int(d[2]), int(d[1])) != hd: st += 1
    stale[fd] = st
    if P:
        try:
            _, recs, _ = P.parse_bulletin_pdf(p, LOOKUP)
            rows_parser[fd] = len(recs)
            for rec in recs:
                if not rec['slug']:
                    unmatched[rec['raw_name']] += 1; unm_dates[rec['raw_name']].append(fd)
        except Exception as e:
            problems.append((p, f'parser v2 error: {e}'))
    if k % 100 == 0: print(f"  ...{k}/{len(files)}", file=sys.stderr)

first, last = min(have), max(have)
allmiss = [first + dt.timedelta(i) for i in range((dt.date.today() - first).days + 1) if first + dt.timedelta(i) not in have]
print(f"\nDate range on disk: {first} -> {last}   (today {dt.date.today()})")
print(f"Dates with a PDF: {len(have)} | dates without a PDF: {len(allmiss)}")
print("\n== Dates WITHOUT a PDF (ranges) ==")
for r in ranges(allmiss): print("  ", r)

print("\n== Dam rows per PDF (plain regex count) ==")
c = collections.Counter(rows_regex.values())
for n, k in sorted(c.items(), reverse=True): print(f"   {n:4} rows: {k} PDFs")
low = [d for d, n in rows_regex.items() if n < 138]
print("PDFs with fewer than 138 rows:", len(low))
for g in groups(low)[:80]:
    nn = sorted({rows_regex[d] for d in g})
    print("  ", g[0] if len(g) == 1 else f"{g[0]}..{g[-1]}", "rows:", nn[0] if len(nn) == 1 else f"{nn[0]}-{nn[-1]}")
if rows_parser:
    diff = [(d, rows_regex[d], rows_parser[d]) for d in rows_parser if rows_regex.get(d) != rows_parser[d]]
    print(f"\n== Parser v2 row count differs from plain count in {len(diff)} PDFs ==")
    for d, a, b in diff[:40]: print(f"   {d}: regex={a} parser={b}")

print(f"\n== 'Status as on Date' header differs from file name: {len(hdr_mismatch)} ==")
for fd, hd in sorted(hdr_mismatch)[:40]: print(f"   file {fd}  header {hd}")

print(f"\n== PDFs with rows observed on an earlier day (stale): {sum(1 for v in stale.values() if v)} ; total stale rows {sum(stale.values())} ==")
print("\n== Dam names the registry does NOT recognise (name: rows, first..last date) ==")
for n, k in unmatched.most_common(40): print(f"   {n!r}: {k} rows, {min(unm_dates[n])}..{max(unm_dates[n])}")
if not unmatched and P: print("   none")

print(f"\n== Problem files: {len(problems)} ==")
for p, why in problems[:40]: print("  ", p, "->", why)
print("\nDone. Output also saved in pdf_inventory.txt")
PYEOF

echo
echo "Saved to: $(pwd)/pdf_inventory.txt  (paste it here or attach the file)"
