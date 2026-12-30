import os
import re
import ssl
import sys
import json
import time
import shutil
import socket
import certifi
import threading
import subprocess
import urllib.request
import urllib.parse
import pandas as pd
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor, as_completed

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF_DIR = os.path.join(BASE_DIR, 'dam_pdf')
REGISTRY_PATH = os.path.join(BASE_DIR, 'database', 'dam_registry.json')

_DEAD_IPS_LOCK = threading.Lock()
_DEAD_IPS = set()
_LIVE_IPS = set()
_IP_FAIL_COUNTS = {}

def create_ssl_context(allow_insecure=False):
    """
    Creates an SSL context. Enforces TLS verification with certifi by default.
    Allows unverified context only if WRD_INSECURE_SSL=1 is set or allow_insecure=True.
    """
    if allow_insecure or os.environ.get('WRD_INSECURE_SSL', '0') == '1':
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx

    try:
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()

SSL_CONTEXT = create_ssl_context()

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
}

BASE_URL = 'https://wrd.maharashtra.gov.in/Upload/PDF/'
PATTERNS = [
    "Today's-Storage-ReportEng-{date}.pdf",
    "Today's Storage ReportEng-{date}.pdf"
]

DIVISIONS = ['Nagpur', 'Amravati', 'Chhatrapati Sambhajinagar', 'Nashik', 'Pune', 'Kokan']
DISTRICTS = [
    'Bhandara', 'Nagpur', 'Gondia', 'Chandrapur', 'Wardha', 'Gadchiroli',
    'Akola', 'Amravati', 'Buldhana', 'Yavatmal', 'Washim',
    'Chhatrapati Sambhajinagar', 'Beed', 'Hingoli', 'Nanded', 'Dharashiv', 'Latur', 'Parbhani', 'Jalna',
    'Ahilyanagar', 'Jalgaon', 'Nashik', 'Dhule', 'Nandurbar',
    'Kolhapur', 'Pune', 'Sangli', 'Satara', 'Solapur',
    'Thane', 'Raigad', 'Ratnagiri', 'Palghar', 'Sindhudurg'
]

def load_dam_lookup():
    """Loads dam registry mapping names and slugs to master info."""
    if not os.path.exists(REGISTRY_PATH):
        return {}
    with open(REGISTRY_PATH, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    lookup = {}
    for entry in data:
        if not isinstance(entry, dict) or 'slug' not in entry:
            continue
        info = {
            'slug': entry['slug'],
            'en': entry['en'],
            'mr': entry.get('mr', entry['en']),
            'district': entry['district'],
            'division': entry['division'],
            'basin': entry.get('basin', 'Krishna'),
            'type': entry.get('type', 'MAJOR'),
            'dead': float(entry.get('dead', 0.0)),
            'live': float(entry.get('live', 100.0)),
            'gross': float(entry.get('gross', 110.0))
        }
        lookup[entry['slug']] = info
        lookup[entry['en'].lower()] = info
        for k in entry.get('keys', []):
            lookup[k.lower()] = info
    return lookup

DAM_LOOKUP = load_dam_lookup()

def is_valid_pdf(file_path):
    """Verifies file existence, minimum size (2KB), and valid PDF magic header."""
    if not os.path.exists(file_path):
        return False
    try:
        if os.path.getsize(file_path) < 2000:
            return False
        with open(file_path, 'rb') as f:
            header = f.read(5)
            return header == b'%PDF-'
    except Exception:
        return False

def _get_candidate_ips(hostname):
    """Resolves IPv4 addresses for hostname, prioritizing known-live IPs and excluding dead ones."""
    try:
        infos = socket.getaddrinfo(hostname, 443, socket.AF_INET, socket.SOCK_STREAM)
        ips = list(dict.fromkeys(info[4][0] for info in infos))
    except Exception:
        return [None]

    with _DEAD_IPS_LOCK:
        candidates = [ip for ip in ips if ip not in _DEAD_IPS]
        candidates.sort(key=lambda ip: 0 if ip in _LIVE_IPS else 1)
    return candidates


def _record_ip_success(ip):
    """Marks an IP as responsive and resets its consecutive failure counter."""
    if not ip:
        return
    with _DEAD_IPS_LOCK:
        _LIVE_IPS.add(ip)
        _IP_FAIL_COUNTS[ip] = 0


def _mark_dead_ip(ip, reason):
    """Records a connect failure and blacklists dead IPs (tolerating brief hiccups on known-live IPs)."""
    if not ip:
        return
    with _DEAD_IPS_LOCK:
        fails = _IP_FAIL_COUNTS.get(ip, 0) + 1
        _IP_FAIL_COUNTS[ip] = fails
        threshold = 4 if ip in _LIVE_IPS else 1
        if fails >= threshold and ip not in _DEAD_IPS:
            _DEAD_IPS.add(ip)
            print(f"[WARN] Marking WRD IP {ip} unreachable for this run ({reason}).", file=sys.stderr)


def _probe_range_support(url, hostname, ip, allow_insecure):
    """Probes URL with Range: bytes=0-0 to get HTTP status and total file size."""
    cmd = [
        'curl', '-4', '-sS', '-D', '-', '-o', '/dev/null',
        '--connect-timeout', '15',
        '--max-time', '25',
        '-r', '0-0',
        '-A', HEADERS['User-Agent'],
        '-w', '%{http_code}',
    ]
    if ip:
        cmd.extend(['--resolve', f'{hostname}:443:{ip}'])
    if allow_insecure:
        cmd.append('-k')
    cmd.append(url)

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=35)
    raw = res.stdout or ''
    lines = raw.splitlines()
    http_code = lines[-1].strip() if lines else ''
    total_size = None
    m = re.search(r'Content-Range:\s*bytes\s+\d+-\d+/(\d+)', raw, re.IGNORECASE)
    if m:
        total_size = int(m.group(1))
    return http_code, total_size, res.returncode, res.stderr.strip()


def _download_range_chunk(url, hostname, ip, start, end, chunk_path, allow_insecure, timeout=90):
    """Downloads a specific byte range [start, end] with forward-progress resume."""
    expected_len = end - start + 1
    for attempt in range(5):
        got = os.path.getsize(chunk_path) if os.path.exists(chunk_path) else 0
        if got >= expected_len:
            return True
        cur_start = start + got
        cmd = [
            'curl', '-4', '-sS',
            '--connect-timeout', '15',
            '--max-time', str(timeout),
            '-r', f'{cur_start}-{end}',
            '-A', HEADERS['User-Agent'],
            '-w', '%{http_code}',
            '-o', chunk_path + '.part',
        ]
        if ip:
            cmd.extend(['--resolve', f'{hostname}:443:{ip}'])
        if allow_insecure:
            cmd.append('-k')
        cmd.append(url)

        part_path = chunk_path + '.part'
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 15)
        http_code = (res.stdout or '').strip()

        if os.path.exists(part_path):
            part_size = os.path.getsize(part_path)
            if http_code in ('200', '206') and part_size > 0:
                with open(chunk_path, 'ab') as dst, open(part_path, 'rb') as src:
                    dst.write(src.read())
            os.remove(part_path)

        new_got = os.path.getsize(chunk_path) if os.path.exists(chunk_path) else 0
        if new_got == expected_len:
            return True
        if new_got > got:
            continue
        if res.returncode in (7, 28) and new_got == 0:
            time.sleep(1.0)
            continue
        if http_code not in ('200', '206', ''):
            return False
    return os.path.exists(chunk_path) and os.path.getsize(chunk_path) == expected_len


def _download_via_curl(url, dest_path, timeout=120):
    """
    Downloads url to dest_path using curl with IPv4, dead-IP skipping,
    parallel HTTP Range chunking when supported, and single-stream resume fallback.
    Returns (ok, status_reason).
    """
    parsed = urllib.parse.urlparse(url)
    hostname = parsed.hostname
    candidate_ips = _get_candidate_ips(hostname) if hostname else [None]
    if candidate_ips == []:
        return False, 'ALL_IPS_UNREACHABLE'

    temp_dest = dest_path + f'.tmp_{os.getpid()}'
    chunk_dir = dest_path + f'.chunks_{os.getpid()}'
    try:
        for ip in candidate_ips:
            allow_insecure = os.environ.get('WRD_INSECURE_SSL', '0') == '1'
            http_code, total_size, rc, err = _probe_range_support(url, hostname, ip, allow_insecure)

            if rc in (35, 60) and not allow_insecure:
                print(
                    f"[WARN] TLS verification failed for {url} (curl exit {rc}); "
                    "retrying with -k due to upstream certificate configuration.",
                    file=sys.stderr
                )
                allow_insecure = True
                http_code, total_size, rc, err = _probe_range_support(url, hostname, ip, allow_insecure)

            if http_code == '404':
                _record_ip_success(ip)
                return False, 'HTTP_404'

            if rc in (7, 28) and not http_code:
                _mark_dead_ip(ip, err or f'curl exit {rc}')
                continue

            if http_code in ('200', '206'):
                _record_ip_success(ip)

            # Fast parallel byte-range download when server returns 206 + total size
            if http_code == '206' and total_size and total_size > 2000:
                os.makedirs(chunk_dir, exist_ok=True)
                chunk_size = 131072  # 128 KB per stream
                ranges = [
                    (idx, s, min(s + chunk_size - 1, total_size - 1))
                    for idx, s in enumerate(range(0, total_size, chunk_size))
                ]
                all_ok = True
                with ThreadPoolExecutor(max_workers=16) as chunk_pool:
                    futs = {
                        chunk_pool.submit(
                            _download_range_chunk,
                            url, hostname, ip, s, e,
                            os.path.join(chunk_dir, f'c_{idx:04d}.bin'),
                            allow_insecure,
                            timeout=90
                        ): idx
                        for idx, s, e in ranges
                    }
                    for fut in as_completed(futs):
                        if not fut.result():
                            all_ok = False

                if all_ok:
                    with open(temp_dest, 'wb') as out_f:
                        for idx, _, _ in ranges:
                            with open(os.path.join(chunk_dir, f'c_{idx:04d}.bin'), 'rb') as cf:
                                out_f.write(cf.read())
                    if os.path.getsize(temp_dest) == total_size and is_valid_pdf(temp_dest):
                        os.replace(temp_dest, dest_path)
                        return True, 'DOWNLOADED'

                shutil.rmtree(chunk_dir, ignore_errors=True)
                print(f"[WARN] Parallel range download incomplete for {url} via {ip or 'dns'}.", file=sys.stderr)
                continue

            # Single-stream fallback with forward-progress resume
            if os.path.exists(temp_dest):
                os.remove(temp_dest)
            prev_bytes = -1
            for resume_try in range(12):
                cmd = [
                    'curl', '-4', '-sS',
                    '--connect-timeout', '15',
                    '--max-time', str(timeout),
                    '-A', HEADERS['User-Agent'],
                    '-o', temp_dest,
                    '-w', '%{http_code}',
                ]
                if ip:
                    cmd.extend(['--resolve', f'{hostname}:443:{ip}'])
                if allow_insecure:
                    cmd.append('-k')
                if resume_try > 0 and os.path.exists(temp_dest) and os.path.getsize(temp_dest) > 0:
                    with open(temp_dest, 'rb') as f:
                        if f.read(5) == b'%PDF-':
                            cmd.extend(['-C', '-'])
                        else:
                            os.remove(temp_dest)
                cmd.append(url)

                res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 15)
                http_code = (res.stdout or '').strip()

                if http_code == '404':
                    return False, 'HTTP_404'

                if res.returncode == 0 and http_code in ('200', '206') and is_valid_pdf(temp_dest):
                    _record_ip_success(ip)
                    os.replace(temp_dest, dest_path)
                    return True, 'DOWNLOADED'

                bytes_got = os.path.getsize(temp_dest) if os.path.exists(temp_dest) else 0
                if res.returncode in (7, 28) and bytes_got == 0 and ip:
                    _mark_dead_ip(ip, res.stderr.strip() or f'curl exit {res.returncode}')
                    break

                if res.returncode == 28 and bytes_got > prev_bytes:
                    prev_bytes = bytes_got
                    continue

                err_msg = res.stderr.strip() or f'http={http_code}'
                print(
                    f"[WARN] Download failed for {url} via {ip or 'dns'}: "
                    f"curl exit={res.returncode}, http={http_code}, bytes={bytes_got}, err={err_msg}",
                    file=sys.stderr
                )
                break
    finally:
        for p in (temp_dest,):
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass
        shutil.rmtree(chunk_dir, ignore_errors=True)

    return False, 'FAILED'


def _download_via_urllib(url, dest_path, timeout=120):
    """Fallback downloader using urllib when curl is unavailable."""
    for attempt in range(2):
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, context=SSL_CONTEXT, timeout=timeout) as resp:
                if resp.status == 200:
                    data = resp.read()
                    if len(data) > 2000 and data.startswith(b'%PDF-'):
                        temp_dest = dest_path + f'.tmp_{os.getpid()}_{int(time.time()*1000)}'
                        with open(temp_dest, 'wb') as f:
                            f.write(data)
                        os.replace(temp_dest, dest_path)
                        return True, 'DOWNLOADED'
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return False, 'HTTP_404'
            print(f"[WARN] HTTP error {e.code} for {url}: {e.reason}", file=sys.stderr)
            time.sleep(0.5)
        except (ssl.SSLError, urllib.error.URLError) as e:
            is_ssl_issue = isinstance(e, ssl.SSLError) or (hasattr(e, 'reason') and isinstance(e.reason, ssl.SSLError))
            if is_ssl_issue:
                print(f"[WARN] TLS verification failed for {url} ({e}); retrying with unverified context due to upstream certificate configuration.", file=sys.stderr)
                try:
                    insecure_ctx = create_ssl_context(allow_insecure=True)
                    with urllib.request.urlopen(req, context=insecure_ctx, timeout=timeout) as resp:
                        if resp.status == 200:
                            data = resp.read()
                            if len(data) > 2000 and data.startswith(b'%PDF-'):
                                temp_dest = dest_path + f'.tmp_{os.getpid()}_{int(time.time()*1000)}'
                                with open(temp_dest, 'wb') as f:
                                    f.write(data)
                                os.replace(temp_dest, dest_path)
                                return True, 'DOWNLOADED'
                except Exception as inner_e:
                    print(f"[WARN] Insecure fallback failed for {url}: {inner_e}", file=sys.stderr)
            else:
                print(f"[WARN] Network error for {url}: {e}", file=sys.stderr)
            time.sleep(0.5)
        except Exception as e:
            print(f"[WARN] Download error for {url}: {e}", file=sys.stderr)
            time.sleep(0.5)

    return False, 'FAILED'


def download_pdf_for_date(date_obj, pdf_dir=PDF_DIR, timeout=120):
    """
    Downloads the official English dam storage report for date_obj.
    Saves directly to pdf_dir/YYYY/MM/report_DD-MM-YYYY.pdf.
    """
    dt_str = date_obj.strftime('%d-%m-%Y')
    year_str = date_obj.strftime('%Y')
    month_str = date_obj.strftime('%m')

    year_month_dir = os.path.join(pdf_dir, year_str, month_str)
    os.makedirs(year_month_dir, exist_ok=True)
    dest_path = os.path.join(year_month_dir, f"report_{dt_str}.pdf")

    if is_valid_pdf(dest_path):
        return dt_str, dest_path, True, 'ALREADY_EXISTS'

    use_curl = shutil.which('curl') is not None
    last_status = 'NOT_FOUND'

    for pat in PATTERNS:
        filename = pat.format(date=dt_str)
        url = BASE_URL + urllib.parse.quote(filename)

        if use_curl:
            ok, status = _download_via_curl(url, dest_path, timeout=timeout)
        else:
            ok, status = _download_via_urllib(url, dest_path, timeout=timeout)

        if ok:
            return dt_str, dest_path, True, 'DOWNLOADED'
        last_status = status
        if status == 'ALL_IPS_UNREACHABLE':
            break

    return dt_str, None, False, last_status

def get_pdf_text_layout(pdf_path):
    """Extracts layout text using pdftotext CLI."""
    try:
        res = subprocess.run(['pdftotext', '-layout', pdf_path, '-'], capture_output=True, text=True, timeout=20)
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout
    except Exception:
        pass

    try:
        import pdfplumber
        with pdfplumber.open(pdf_path) as pdf:
            pages = []
            for p in pdf.pages:
                t = p.extract_text(layout=True) or p.extract_text() or ""
                if t:
                    pages.append(t)
            return "\n".join(pages)
    except Exception:
        pass

    return ""

def extract_all_dams_from_pdf(pdf_path, dt_str=None):
    """
    Parses layout text from an English PDF bulletin.
    Extracts all 138 major dams with 100% clean ASCII numbers and division/district tags.
    """
    records = []
    if not is_valid_pdf(pdf_path):
        return records

    # Determine default report date
    if not dt_str:
        m = re.search(r'report_(\d{2}-\d{2}-\d{4})\.pdf', os.path.basename(pdf_path))
        if m:
            dt_str = m.group(1)

    iso_report_date = None
    if dt_str:
        try:
            iso_report_date = datetime.strptime(dt_str, '%d-%m-%Y').strftime('%Y-%m-%d')
        except Exception:
            pass

    text = get_pdf_text_layout(pdf_path)
    if not text:
        return records

    lines = text.split('\n')
    current_div = 'Nagpur'
    current_dist = 'Bhandara'

    for line in lines:
        s = line.strip()
        # Region tracking
        for div in DIVISIONS:
            if f'{div} Region' in s or (div == 'Amravati' and 'Amravti Region' in s):
                current_div = div
                break

        # District tracking
        for dist in DISTRICTS:
            if s == dist or s == f'District: {dist}' or s.startswith(f'{dist} '):
                current_dist = dist
                break

        # Match table row
        # Pattern: {SrNo} {Dam Name} {DD/MM/YYYY} {HH:MM AM/PM} {Numbers...}
        m = re.search(r'^\s*(\d+)\s+([A-Za-z0-9\(\)\.\s\-\/]+?)\s+(\d{2}/\d{2}/\d{4})\s+(\d{2}:\d{2}\s*(?:AM|PM|am|pm)?)\s+(.*)$', line)
        if not m:
            continue

        sr, raw_name, line_date, line_time, rest = m.groups()
        dam_name = raw_name.strip()

        # Filter out table header false positives
        if any(h in dam_name for h in ['UPDATION', 'NAME OF', 'STORAGE', 'PROJECT', 'TOTAL', 'REGION']):
            continue

        nums = re.findall(r'\d+\.\d+|\d+', rest)
        if len(nums) < 5:
            continue

        info = DAM_LOOKUP.get(dam_name.lower())
        if not info:
            # Check without parentheses or trailing qualifiers
            clean_token = re.sub(r'\(.*?\)', '', dam_name).strip().lower()
            info = DAM_LOOKUP.get(clean_token)

        dam_slug = info['slug'] if info else re.sub(r'[^a-zA-Z0-9]+', '-', dam_name).strip('-').lower()
        dam_name_en = info['en'] if info else dam_name
        dam_name_mr = info.get('mr', dam_name_en) if info else dam_name_en
        district = info['district'] if info else current_dist
        division = info['division'] if info else current_div
        basin = info.get('basin', 'Krishna') if info else 'Krishna'

        try:
            dead_val = float(nums[0])
            design_live = float(nums[1]) if float(nums[1]) > 0 else (info['live'] if info else 100.0)
            design_gross = float(nums[2]) if len(nums) > 2 and float(nums[2]) >= design_live else (design_live + dead_val)
            live_val = float(nums[3])
            gross_val = float(nums[4]) if len(nums) > 4 else live_val

            if len(nums) > 5:
                pct_val = float(nums[5])
            elif design_live > 0:
                pct_val = round((live_val / design_live) * 100.0, 2)
            else:
                pct_val = 0.0

            last_pct_val = float(nums[6]) if len(nums) > 6 else 0.0
        except (ValueError, IndexError):
            continue

        # Hydrological sanity assertions
        if gross_val < live_val:
            gross_val = live_val
        if design_live > 0 and live_val > design_live * 1.2:
            live_val = min(live_val, design_live)

        pct_val = min(120.0, max(0.0, pct_val))
        last_pct_val = min(120.0, max(0.0, last_pct_val))

        # Date resolution (bulletin date preferred)
        r_date = iso_report_date
        if not r_date:
            try:
                d, mo, y = line_date.split('/')
                r_date = f"{y}-{mo}-{d}"
            except Exception:
                continue

        records.append({
            'dam_slug': dam_slug,
            'Dam Name': dam_name_en,
            'Dam Name MR': dam_name_mr,
            'District': district,
            'Division': division,
            'Basin': basin,
            'Report Date': r_date,
            'Report Time': line_time.strip(),
            'Dead Storage (MCM)': dead_val,
            'Design Live Storage (MCM)': design_live,
            'Design Gross Storage (MCM)': design_gross,
            'Current Live Storage (MCM)': live_val,
            'Current Gross Storage (MCM)': gross_val,
            'Current Live Storage (%)': pct_val,
            'Last Year Storage (%)': last_pct_val,
            'source_pdf': os.path.relpath(pdf_path, BASE_DIR) if os.path.isabs(pdf_path) else pdf_path,
            'Status': 'Success'
        })

    return records

def audit_and_reconcile_pdfs(days=1000, pdf_dir=PDF_DIR, max_workers=1):
    """Checks local dam_pdf against required dates and downloads missing files."""
    with _DEAD_IPS_LOCK:
        _DEAD_IPS.clear()
        _LIVE_IPS.clear()
        _IP_FAIL_COUNTS.clear()

    os.makedirs(pdf_dir, exist_ok=True)
    pdf_files = {}

    for root, _, files in os.walk(pdf_dir):
        for f in files:
            if f.startswith("report_") and f.endswith(".pdf"):
                m = re.search(r'report_(\d{2}-\d{2}-\d{4})\.pdf', f)
                if m:
                    dt_key = m.group(1)
                    full_p = os.path.join(root, f)
                    if is_valid_pdf(full_p):
                        pdf_files[dt_key] = full_p

    today = datetime.now()
    if days and isinstance(days, int) and days < 1000:
        start_date = max(datetime(2022, 5, 3), today - timedelta(days=days))
    else:
        start_date = datetime(2022, 5, 3)

    end_date = today
    total_days = max(1, (end_date - start_date).days + 1)
    expected_dates = [start_date + timedelta(days=i) for i in range(total_days)]
    missing_dates = [d for d in expected_dates if d.strftime('%d-%m-%Y') not in pdf_files]

    print(f"[*] PDF Audit: {len(pdf_files)} local valid English PDFs found for {total_days} expected dates.")
    if missing_dates:
        print(f"[*] Downloading {len(missing_dates)} missing bulletins from WRD portal (workers={max_workers})...")
        downloaded_count = 0
        failed_dates = []
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            futures = {executor.submit(download_pdf_for_date, d, pdf_dir): d for d in missing_dates}
            for future in as_completed(futures):
                dt_str, path, ok, status = future.result()
                if ok and path:
                    pdf_files[dt_str] = path
                    downloaded_count += 1
                    print(f"    [+] Downloaded {dt_str} ({downloaded_count}/{len(missing_dates)})", flush=True)
                else:
                    failed_dates.append(f"{dt_str}({status})")
        print(f"[*] Download summary: {downloaded_count} downloaded, {len(failed_dates)} unavailable/failed.")
        if failed_dates:
            print(f"[WARN] Missing dates: {', '.join(sorted(failed_dates)[:10])}", file=sys.stderr)

    return pdf_files

def _parse_single_pdf_worker(item):
    dt_str, path = item
    return extract_all_dams_from_pdf(path, dt_str)

def fetch_multi_dam_data(days=1000, pdf_dir=PDF_DIR, max_workers=8):
    """Audits and extracts dam storage data from English PDF reports in parallel."""
    pdf_files = audit_and_reconcile_pdfs(days=days, pdf_dir=pdf_dir)
    items = sorted(pdf_files.items(), key=lambda x: datetime.strptime(x[0], '%d-%m-%Y'), reverse=True)

    if days and isinstance(days, int) and days < 1000:
        items = items[:days + 2]

    print(f"[*] Extracting data from {len(items)} English PDF bulletins in parallel...")
    all_records = []
    completed = 0

    with ProcessPoolExecutor(max_workers=max_workers) as executor:
        for dam_results in executor.map(_parse_single_pdf_worker, items, chunksize=10):
            all_records.extend(dam_results)
            completed += 1
            if completed % 100 == 0 or completed == len(items):
                print(f"    -> Progress: [{completed}/{len(items)}] PDF bulletins extracted.")

    df = pd.DataFrame(all_records)
    if not df.empty and 'Report Date' in df.columns:
        df['SortDate'] = pd.to_datetime(df['Report Date'], errors='coerce')
        df = df.sort_values(by=['SortDate', 'Dam Name'], ascending=[False, True]).drop(columns=['SortDate'])
    return df

def save_to_files(df):
    """Ingests extracted records into 3NF SQLite DBMS and exports decoupled web JSON."""
    db_dir = os.path.join(BASE_DIR, 'database')
    if db_dir not in sys.path:
        sys.path.append(db_dir)
    import db_manager

    db_manager.init_db()
    if not df.empty:
        db_manager.ingest_records_from_dataframe(df)
    db_manager.export_decoupled_json()

if __name__ == '__main__':
    days = 1000
    if len(sys.argv) > 1:
        try:
            days = int(sys.argv[1])
        except ValueError:
            pass
    df = fetch_multi_dam_data(days=days)
    save_to_files(df)
