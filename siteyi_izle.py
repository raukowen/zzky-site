#!/usr/bin/env python3
"""Klasör değişince siteyi hazırlar; isteğe bağlı yerel canlı önizleme sunar."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
import argparse
import hashlib
import json
import subprocess
import sys
import time
import webbrowser

ROOT = Path(__file__).resolve().parent


def snapshot():
    files = [ROOT/'site-kaynaklari.json', ROOT/'siteyi_hazirla.py', ROOT/'icerik_duzeni.py']
    for folder in ('icerik', 'site-tasarimi', 'oyun-kaynak/cikti', 'oyun-github/src'):
        files.extend((ROOT/folder).rglob('*'))
    return tuple(sorted((str(p), p.stat().st_mtime_ns, p.stat().st_size) for p in files
                        if p.is_file() and not p.name.startswith(('~$', '.'))))


def prepare():
    result = subprocess.run([sys.executable, str(ROOT/'siteyi_hazirla.py')], cwd=ROOT)
    if result.returncode:
        print('Son çalışan site korunuyor. Yukarıdaki sorunu düzeltip dosyayı kaydedin.', flush=True)
        return False
    version = hashlib.sha256(b''.join((ROOT/'site'/p).read_bytes() for p in ('index.html','data.js','app.js','style.css','finish.css','atelier.js','spatial.js','favicon.svg') if (ROOT/'site'/p).exists())).hexdigest()
    (ROOT/'site/guncelleme.json').write_text(json.dumps({'version': version}), encoding='utf-8')
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--tarayici-acma', action='store_true')
    args = parser.parse_args()
    if not prepare(): return 1
    server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(SimpleHTTPRequestHandler, directory=str(ROOT/'site')))
    Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/?izle=1'
    print('Önizleme: '+url+'\nBu pencere açıkken dosyalar kaydedildikçe site yenilenir. Bitirmek için Ctrl+C.', flush=True)
    if not args.tarayici_acma: webbrowser.open(url)
    last = snapshot()
    try:
        while True:
            time.sleep(1)
            current = snapshot()
            if current != last:
                time.sleep(.7)  # Kaydetme sırasında yarım dosya okumamak için kısa gecikme.
                prepare()
                last = snapshot()
    except KeyboardInterrupt:
        print('\nOtomatik hazırlama durduruldu.')
    finally:
        server.shutdown()
    return 0


if __name__ == '__main__':
    sys.exit(main())
