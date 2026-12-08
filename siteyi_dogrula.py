#!/usr/bin/env python3
"""Yeni içerikleri de kapsayan, bağımlılıksız statik yayın kontrolü."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlparse, unquote
import argparse
import json
import re


class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if not value:
                continue
            if key in ('href', 'src', 'data', 'data-full', 'data-vault-src', 'data-model-src', 'data-sim-src', 'data-bark-src'):
                self.values.append(value)
            elif key == 'srcset':
                for item in value.split(','):
                    parts = item.strip().split()
                    if parts:
                        self.values.append(parts[0])


def verify(folder):
    data = json.loads((folder/'data.js').read_text(encoding='utf-8').split('=', 1)[1].rstrip(';\n'))
    pages = data['pages']
    errors, count = [], 0
    for root in data['roots']:
        if root not in pages: errors.append('Eksik ana sayfa: '+root)
    documents = [('index', (folder/'index.html').read_text(encoding='utf-8'))]
    for ident, page in pages.items():
        if page.get('parent') and page['parent'] not in pages:
            errors.append('Eksik üst sayfa: '+ident)
        documents.append((ident, page['body']))
        if page.get('cover') and not (folder/page['cover']).is_file():
            errors.append('Eksik kapak: '+ident)
    for ident, source in documents:
        parser = References()
        parser.feed(source)
        for value in parser.values:
            if urlparse(value).scheme or value.startswith('//'): continue
            count += 1
            if value.startswith('#'):
                if unquote(value[1:]) not in pages and value != '#main':
                    errors.append(ident+': bilinmeyen sayfa '+value)
            else:
                target = (folder/unquote(urlparse(value).path)).resolve()
                if not target.is_relative_to(folder.resolve()) or not target.is_file():
                    errors.append(ident+': eksik dosya '+value)
    for stylesheet in folder.glob('*.css'):
        for groups in re.findall(r'''url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)''', stylesheet.read_text(encoding='utf-8')):
            value = next(v for v in groups if v).strip()
            if urlparse(value).scheme or value.startswith('#'): continue
            count += 1
            if not (stylesheet.parent/unquote(value)).is_file():
                errors.append('Eksik stil varlığı: '+value)
    for name in ('oyun/index.html', 'oyun/oyun.js', 'oyun/oyun.css', '.nojekyll'):
        if not (folder/name).is_file(): errors.append('Eksik yayın dosyası: '+name)
    if errors:
        raise ValueError('\n'.join(errors))
    print(f'Yayın kontrolü geçti: {len(pages)} sayfa, {count} yerel referans; yerel oyun hazır.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=Path(__file__).resolve().parent/'site')
    verify(parser.parse_args().site)
