#!/usr/bin/env python3
"""Word kaynaklarını değiştirmeden, sunucu gerektirmeyen site çıktısı hazırlar."""
from pathlib import Path
from hashlib import sha256
from io import BytesIO
from urllib.parse import urlparse, parse_qs
import argparse
import html
import json
import mimetypes
import re
import shutil
import struct
import sys
import subprocess
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from icerik_duzeni import FolderContent, IMAGES, natural

ROOT = Path(__file__).resolve().parent
NS = {'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
      'a':'http://schemas.openxmlformats.org/drawingml/2006/main',
      'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None

def normalized(value):
    return unicodedata.normalize('NFC', value).replace('\u200b','').strip()

def find_file(pattern):
    found = sorted(ROOT.glob(pattern))
    if len(found) != 1:
        raise ValueError(f'Tek bir kaynak bekleniyor: {pattern} ({len(found)} bulundu)')
    return found[0]

def slug(value):
    return re.sub(r'[^\w-]+','-',normalized(value).replace('İ','i').lower()).strip('-') or 'icerik'

def esc(value):
    return html.escape(str(value), quote=True)


def derive_vault_key(password, salt):
    h = sha256(salt + b':' + password.encode('utf-8')).digest()
    for _ in range(4095):
        h = sha256(h + salt).digest()
    verify = sha256(b'verify:' + h + salt).hexdigest()[:24]
    return h, verify


def chacha20_xor(data, key, nonce, counter=1):
    constants = (0x61707865, 0x3320646e, 0x79622d32, 0x6b206574)
    key_words = struct.unpack('<8I', key)
    nonce_words = struct.unpack('<3I', nonce)
    out = bytearray(len(data))
    mv = memoryview(data)
    offset = 0
    total = len(data)
    blk_counter = counter
    while offset < total:
        st = [
            constants[0], constants[1], constants[2], constants[3],
            key_words[0], key_words[1], key_words[2], key_words[3],
            key_words[4], key_words[5], key_words[6], key_words[7],
            blk_counter & 0xffffffff, nonce_words[0], nonce_words[1], nonce_words[2],
        ]
        w = st[:]
        for _ in range(10):
            for a, b, c, d in ((0,4,8,12),(1,5,9,13),(2,6,10,14),(3,7,11,15),(0,5,10,15),(1,6,11,12),(2,7,8,13),(3,4,9,14)):
                w[a] = (w[a] + w[b]) & 0xffffffff; x = w[d] ^ w[a]; w[d] = ((x << 16) | (x >> 16)) & 0xffffffff
                w[c] = (w[c] + w[d]) & 0xffffffff; x = w[b] ^ w[c]; w[b] = ((x << 12) | (x >> 20)) & 0xffffffff
                w[a] = (w[a] + w[b]) & 0xffffffff; x = w[d] ^ w[a]; w[d] = ((x << 8)  | (x >> 24)) & 0xffffffff
                w[c] = (w[c] + w[d]) & 0xffffffff; x = w[b] ^ w[c]; w[b] = ((x << 7)  | (x >> 25)) & 0xffffffff
        stream = struct.pack('<16I', *((w[i] + st[i]) & 0xffffffff for i in range(16)))
        chunk = bytes(mv[offset:offset + 64])
        clen = len(chunk)
        out[offset:offset + clen] = (int.from_bytes(chunk, 'little') ^ int.from_bytes(stream[:clen], 'little')).to_bytes(clen, 'little')
        offset += clen
        blk_counter += 1
    return bytes(out)


def extract_odt_html(path):
    ns_office = '{urn:oasis:names:tc:opendocument:xmlns:office:1.0}'
    ns_text = '{urn:oasis:names:tc:opendocument:xmlns:text:1.0}'
    ns_table = '{urn:oasis:names:tc:opendocument:xmlns:table:1.0}'
    ns_style = '{urn:oasis:names:tc:opendocument:xmlns:style:1.0}'
    ns_fo = '{urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0}'
    ns_xlink = '{http://www.w3.org/1999/xlink}'
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read('content.xml'))
    bold_styles, italic_styles = set(), set()
    for st in root.findall(f'.//{ns_style}style'):
        sname = st.get(f'{ns_style}name', '')
        tp = st.find(f'{ns_style}text-properties')
        if tp is not None:
            if tp.get(f'{ns_fo}font-weight') == 'bold':
                bold_styles.add(sname)
            if tp.get(f'{ns_fo}font-style') == 'italic':
                italic_styles.add(sname)

    def inline(node):
        parts = []
        if node.text:
            parts.append(esc(node.text))
        for ch in node:
            tag = ch.tag
            if tag == f'{ns_text}line-break':
                parts.append('<br>')
            elif tag == f'{ns_text}tab':
                parts.append('&emsp;')
            elif tag == f'{ns_text}s':
                cnt = int(ch.get(f'{ns_text}c', '1') or '1')
                parts.append(' ' * cnt)
            elif tag == f'{ns_text}a':
                href = ch.get(f'{ns_xlink}href', '')
                inner = inline(ch)
                if urlparse(href).scheme in ('http', 'https', 'mailto'):
                    parts.append(f'<a href="{esc(href)}" target="_blank" rel="noopener">{inner}</a>')
                else:
                    parts.append(inner)
            elif tag == f'{ns_text}span':
                sname = ch.get(f'{ns_text}style-name', '')
                inner = inline(ch)
                if sname in bold_styles:
                    inner = f'<strong>{inner}</strong>'
                if sname in italic_styles:
                    inner = f'<em>{inner}</em>'
                parts.append(inner)
            else:
                parts.append(inline(ch))
            if ch.tail:
                parts.append(esc(ch.tail))
        return ''.join(parts)

    def render_block(node):
        tag = node.tag
        if tag == f'{ns_text}h':
            lvl = min(4, max(2, int(node.get(f'{ns_text}outline-level', '2') or '2') + 1))
            txt = inline(node).strip()
            return f'<h{lvl}>{txt}</h{lvl}>' if normalized(re.sub(r'<[^>]+>', '', txt)) else ''
        if tag == f'{ns_text}p':
            sname = node.get(f'{ns_text}style-name', '')
            txt = inline(node).strip()
            plain_txt = normalized(re.sub(r'<[^>]+>', '', html.unescape(txt)))
            if not plain_txt:
                return ''
            if sname in bold_styles:
                txt = f'<strong>{txt}</strong>'
            is_head = len(plain_txt) < 95 and (
                plain_txt.endswith(';') and len(plain_txt) < 55
                or (plain_txt.isupper() and len(plain_txt) > 3)
                or re.match(r'^(?:\d+[.)]|[-•]?\s*[A-ZÇĞİÖŞÜ][\wÇĞİÖŞÜçğıöşü\s/()-]{2,45}:)$', plain_txt)
            )
            if is_head:
                clean_h = re.sub(r'</?strong>', '', txt)
                return f'<h3>{clean_h}</h3>'
            return f'<p>{txt}</p>'
        if tag == f'{ns_text}list':
            items = []
            for li in node.findall(f'{ns_text}list-item'):
                inner = ''.join(render_block(c) for c in li)
                inner = re.sub(r'^<p>(.*)</p>$', r'\1', inner, flags=re.S)
                if normalized(re.sub(r'<[^>]+>', '', inner)):
                    items.append(f'<li>{inner}</li>')
            return f'<ul>{"".join(items)}</ul>' if items else ''
        if tag == f'{ns_table}table':
            rows = []
            for tr in node.findall(f'.//{ns_table}table-row'):
                cells = []
                for tc in tr.findall(f'{ns_table}table-cell'):
                    cell_html = ''.join(render_block(c) for c in tc)
                    cells.append(f'<td>{cell_html}</td>')
                if cells:
                    rows.append(f'<tr>{"".join(cells)}</tr>')
            return f'<div class="vault-table-wrap"><table>{"".join(rows)}</table></div>' if rows else ''
        return ''.join(render_block(c) for c in node)

    office_text = root.find(f'.//{ns_office}text')
    if office_text is None:
        return ''
    return '<div class="vault-prose">' + ''.join(render_block(ch) for ch in office_text) + '</div>'


def extract_docx_html(path):
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read('word/document.xml'))
    body = root.find('w:body', NS)
    if body is None:
        return ''
    out = []
    list_buf = []

    def flush_list():
        if list_buf:
            out.append('<ul>' + ''.join(f'<li>{item}</li>' for item in list_buf) + '</ul>')
            list_buf.clear()

    def render_para(p):
        p_style = p.find('w:pPr/w:pStyle', NS)
        style_val = p_style.get('{' + NS['w'] + '}val', '') if p_style is not None else ''
        is_list = p.find('w:pPr/w:numPr', NS) is not None
        chunks = []
        raw_chars = []
        all_bold = True
        has_alpha = False
        for r in p.findall('.//w:r', NS):
            t_parts = []
            for t in r.iter():
                tname = t.tag.split('}')[-1]
                if tname == 't':
                    t_parts.append(t.text or '')
                elif tname in ('br', 'cr'):
                    t_parts.append('\n')
                elif tname == 'tab':
                    t_parts.append('\t')
            txt = ''.join(t_parts)
            if not txt:
                continue
            raw_chars.append(txt)
            bold = r.find('w:rPr/w:b', NS) is not None
            italic = r.find('w:rPr/w:i', NS) is not None
            if normalized(txt):
                has_alpha = True
                if not bold:
                    all_bold = False
            frag = esc(txt).replace('\n', '<br>').replace('\t', '&emsp;')
            if bold:
                frag = f'<strong>{frag}</strong>'
            if italic:
                frag = f'<em>{frag}</em>'
            chunks.append(frag)
        plain_txt = normalized(''.join(raw_chars))
        if not plain_txt:
            return None, False
        joined = ''.join(chunks)
        if is_list:
            return joined, True
        is_heading = (
            style_val.lower().startswith('heading')
            or (len(plain_txt) < 95 and ((has_alpha and all_bold) or (plain_txt.isupper() and len(plain_txt) > 3)))
            or (len(plain_txt) < 60 and plain_txt.endswith(';'))
        )
        if is_heading:
            clean_h = re.sub(r'</?strong>', '', joined)
            return f'<h3>{clean_h}</h3>', False
        return f'<p>{joined}</p>', False

    for child in body:
        ctag = child.tag.split('}')[-1]
        if ctag == 'p':
            rendered, is_li = render_para(child)
            if not rendered:
                continue
            if is_li:
                list_buf.append(rendered)
            else:
                flush_list()
                out.append(rendered)
        elif ctag == 'tbl':
            flush_list()
            rows = []
            for tr in child.findall('w:tr', NS):
                cells = []
                for tc in tr.findall('w:tc', NS):
                    cell_parts = []
                    for p in tc.findall('w:p', NS):
                        rendered, _ = render_para(p)
                        if rendered:
                            cell_parts.append(rendered)
                    cells.append('<td>' + ''.join(cell_parts) + '</td>')
                if cells:
                    rows.append('<tr>' + ''.join(cells) + '</tr>')
            if rows:
                out.append('<div class="vault-table-wrap"><table>' + ''.join(rows) + '</table></div>')
    flush_list()
    return '<div class="vault-prose">' + ''.join(out) + '</div>'

class Builder:
    def __init__(self, config, output, initialize=False):
        self.config, self.output = config, output
        self.assets = output/'assets'
        self.assets.mkdir(parents=True, exist_ok=True)
        self.pages, self.documents, self.ledger, self.instructions = {}, {}, [], []
        self.used_images = set()
        self.original_assets = {}
        self.folders = FolderContent(self, ROOT, initialize)
        self.active_assets = set()
        self.excluded = set(config.get('excluded_files',[]))
        self.equivalents = json.loads((ROOT/'inceleme/gorsel-eslestirmeleri.json').read_text()) if (ROOT/'inceleme/gorsel-eslestirmeleri.json').exists() else {}

    def asset(self, content, name, image=False):
        digest = sha256(content).hexdigest()
        if image and self.folders.initialize: self.original_assets[digest] = (content, name)
        self.used_images.add(digest) if image else None
        suffix = Path(name).suffix.lower()
        if image and Image is not None and suffix not in ('.svg','.gif'):
            with Image.open(BytesIO(content)) as opened:
                im = ImageOps.exif_transpose(opened)
                has_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
                im = im.convert('RGBA' if has_alpha else 'RGB')
                orig_w, orig_h = im.size
                max_dim = max(orig_w, orig_h)
                full = self.assets/(digest[:24]+'.webp')
                if max_dim <= 1280:
                    if not full.exists():
                        if max_dim <= 420:
                            im.save(full, 'WEBP', lossless=True, quality=100)
                        else:
                            im.save(full, 'WEBP', quality=95, method=4)
                    self.active_assets.add(full.name)
                    return {'src':'assets/'+full.name,'full':'assets/'+full.name,'w':orig_w,'h':orig_h,'hash':digest}
                thumb = self.assets/(digest[:24]+'-kucuk.webp')
                full_im = im.copy()
                full_im.thumbnail((2400, 2400), Image.Resampling.LANCZOS)
                fw, fh = full_im.size
                if not full.exists():
                    full_im.save(full, 'WEBP', quality=92, method=4)
                thumb_im = im.copy()
                thumb_im.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
                tw, th = thumb_im.size
                if not thumb.exists():
                    thumb_im.save(thumb, 'WEBP', quality=90, method=4)
                self.active_assets.update([full.name, thumb.name])
                return {
                    'src': 'assets/'+thumb.name,
                    'full': 'assets/'+full.name,
                    'srcset': f'assets/{thumb.name} {tw}w, assets/{full.name} {fw}w',
                    'w': orig_w,
                    'h': orig_h,
                    'hash': digest
                }
        target = self.assets/(digest[:24]+suffix)
        if not target.exists(): target.write_bytes(content)
        self.active_assets.add(target.name)
        return {'src':'assets/'+target.name,'full':'assets/'+target.name,'hash':digest}

    def document(self, path):
        path = Path(path)
        if not path.is_absolute(): path = ROOT/path
        key = str(path.relative_to(ROOT))
        if key in self.documents: return self.documents[key]
        blocks=[]
        with zipfile.ZipFile(path) as z:
            root=ET.fromstring(z.read('word/document.xml'))
            rels={e.get('Id'):e.get('Target') for e in ET.fromstring(z.read('word/_rels/document.xml.rels'))} if 'word/_rels/document.xml.rels' in z.namelist() else {}
            for number,p in enumerate(root.findall('.//w:body//w:p',NS),1):
                runs, images = [], []
                for r in p.findall('.//w:r',NS):
                    text=''
                    for t in r.iter():
                        tag=t.tag.split('}')[-1]
                        if tag=='t': text+=t.text or ''
                        elif tag in ('br','cr'):text+='\n'
                        elif tag=='tab':text+='\t'
                    color=r.find('w:rPr/w:color',NS)
                    runs.append({'text':text,'red':color is not None and color.get('{'+NS['w']+'}val','').upper()=='FF0000',
                                 'bold':r.find('w:rPr/w:b',NS) is not None,'italic':r.find('w:rPr/w:i',NS) is not None})
                    for blip in r.findall('.//a:blip',NS):
                        target=rels.get(blip.get('{'+NS['r']+'}embed'))
                        if target:
                            data=z.read('word/'+target)
                            asset=self.asset(data,target,True)
                            asset['name']=Path(target).name
                            images.append(asset)
                text=''.join(r['text'] for r in runs)
                if text or images:
                    links=[]
                    for link in p.findall('.//w:hyperlink',NS):
                        target=rels.get(link.get('{'+NS['r']+'}id'),'')
                        label=''.join(t.text or '' for t in link.findall('.//w:t',NS))
                        if normalized(label) and urlparse(target).scheme in ('http','https','mailto'):
                            links.append((label,target))
                    blocks.append({'text':text,'runs':runs,'images':images,'links':links,'source':key,'paragraph':number})
        self.documents[key]={'blocks':blocks,'sha256':sha256(path.read_bytes()).hexdigest()}
        return self.documents[key]

    def clean(self, block):
        original=block['text']; text=original
        # Kırmızı parantezler editör talimatlarıdır; kırmızı bölüm adları korunur.
        ranges=[]; position=0
        red_positions=set()
        for r in block['runs']:
            if r['red']:red_positions.update(range(position,position+len(r['text'])))
            position+=len(r['text'])
        for m in re.finditer(r'\([^)]*\)', original):
            is_red=any(i in red_positions for i in range(m.start(),m.end()))
            gilama_note=Path(block['source']).name.startswith('Gılama') and m.group().startswith(('(Buraya','(Daha cüretkar','(Sahne sunum','(Havan','(Bağ çelik','(Ekilen fide'))
            if is_red or gilama_note:ranges.append((m.start(),m.end()))
        for start,end in reversed(ranges):
            self.instructions.append({'source':block['source'],'paragraph':block['paragraph'],'text':original[start:end]})
            text=text[:start]+text[end:]
        if block['source'].endswith('/offerings.docx'):
            if text.startswith('2020 / Seten Restoran Yılbaşı Kutlaması'):
                text='2021'+text[4:]
            text=text.replace("Her sene Congresium'da gerçekleşen Art Ankara, 2020 yılında", "Her sene Congresium'da gerçekleşen Art Ankara, 2021 yılında")
        return text

    def rich(self, text, links=()):
        # Bağlantının etiketi de belgedeki metnin aynısıdır.
        pattern=r'https?://[^\s<>]+|(?:www\.)?(?:youtube\.com|youtu\.be)/[^\s<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}'
        targets={label:target for label,target in links if urlparse(target).scheme in ('http','https','mailto') or target.startswith('#')}
        if targets:pattern='|'.join(re.escape(label) for label in sorted(targets,key=len,reverse=True))+'|'+pattern
        chunks=[]; end=0
        for m in re.finditer(pattern,text):
            chunks.append(esc(text[end:m.start()]))
            value=m.group(); href=targets.get(value) or (value if value.startswith('http') else ('https://'+value if '/' in value else 'mailto:'+value))
            chunks.append('<a href="'+esc(href)+'"'+(' target="_blank" rel="noopener"' if value.startswith('http') or (value in targets and href.startswith('http')) else '')+'>'+esc(value)+'</a>')
            end=m.end()
        chunks.append(esc(text[end:]))
        return ''.join(chunks)

    def text(self, block, tag='p'):
        value=self.clean(block)
        if not normalized(value):return ''
        item=len(self.ledger)
        self.ledger.append({'source':block['source'],'paragraph':block['paragraph'],'original':block['text'],'displayed':value})
        src_posix=block['source'].replace('\\','/')
        links=block.get('links',()) if src_posix.endswith('/offerings.docx') or 'icerik/' in src_posix else ()
        return f'<{tag} data-text="{item}">'+self.rich(value,links)+f'</{tag}>'

    def offerings_chronology(self, blocks):
        events=[]
        for block in blocks:
            if re.match(r'^20\d{2} / ',normalized(block['text'])):
                events.append([])
            if events:events[-1].append(block)
        years=sorted({normalized(self.clean(event[0]))[:4] for event in events})
        label=(years[0]+'–'+years[-1] if len(years)>1 else years[0]) if years else 'Etkinlikler'
        out=['<section class="offerings-chronology prose" aria-label="Etkinlik kronolojisi"><h2>'+label+'</h2>']
        for event in events:
            first=event[0]
            title=re.split(r'\s+https?://|\n',self.clean(first),maxsplit=1)[0]
            self.text(first)  # Birebir kaynak kontrolü için paragrafın tamamını kaydet.
            links=first.get('links',())
            # Başlığı ayırırken kaynak paragrafın boşlukları ve cümleleri korunur.
            lead=f'<div data-text="{len(self.ledger)-1}" class="event-lead"><h3>'+self.rich(title,links)+'</h3>'+self.rich(self.clean(first)[len(title):],links)+'</div>'
            videos=''.join(self.video(url,link=False) for url in re.findall(r'https://(?:www\.)?(?:youtube\.com|youtu\.be)/[^\s)<>]+',self.clean(first)))
            images=''.join(self.image(im) for im in first['images'])
            out.append('<article class="offering-event">'+lead+videos+images+self.body(event[1:])+'</article>')
        return ''.join(out)+'</section>'

    def image(self, im, caption='', route=None):
        caption=im.get('caption',caption)
        alt=caption or im.get('name','')
        w, h = im.get('w'), im.get('h')
        dims = (f' width="{w}" height="{h}"' if w and h else '')
        srcset = (f' srcset="{esc(im["srcset"])}" sizes="(max-width: 760px) 92vw, (max-width: 1200px) 46vw, 760px"' if im.get('srcset') else '')
        small = bool(w and h and max(w, h) < 540)
        small_attr = f' data-small="true" style="--nat-w:{w}px;--nat-h:{h}px"' if small else (f' style="--nat-w:{w}px;--nat-h:{h}px"' if w and h else '')
        image='<img src="'+esc(im['src'])+'"'+srcset+dims+' alt="'+esc(alt)+'" loading="lazy" decoding="async">'
        if route:image='<a href="#'+esc(route)+'">'+image+'</a>'
        else:image='<button class="art" data-full="'+esc(im['full'])+'" data-caption="'+esc(caption)+'"'+(f' data-w="{w}" data-h="{h}"' if w and h else '')+' aria-label="Görseli büyüt">'+image+'</button>'
        return '<figure'+small_attr+'>'+image+('<figcaption>'+esc(caption)+'</figcaption>' if caption else '')+'</figure>'

    def video(self, url, label=None, link=True):
        parsed=urlparse(url);qs=parse_qs(parsed.query)
        vid=qs.get('v',[None])[0]
        is_shorts='/shorts/' in parsed.path
        if is_shorts:vid=parsed.path.rsplit('/',1)[-1]
        if parsed.netloc=='youtu.be':vid=parsed.path.strip('/')
        if vid and re.fullmatch(r'[\w-]{11}',vid):embed='https://www.youtube-nocookie.com/embed/'+vid
        elif qs.get('list'):embed='https://www.youtube-nocookie.com/embed/videoseries?list='+qs['list'][0];vid=''
        else:return '<p class="video-link">'+self.rich(url)+'</p>'
        embed+=('&' if '?' in embed else '?')+'playsinline=1&rel=0'
        action='YouTube’da oynatma listesini aç ↗' if not vid else 'YouTube’da izle ↗'
        attrs=f' data-watch-url="{esc(url)}"'+(f' data-video-id="{esc(vid)}"' if vid else '')+(' data-shorts="true"' if is_shorts else '')
        return '<div class="video"'+attrs+'><iframe loading="lazy" src="'+esc(embed)+'" title="'+esc(label or 'YouTube')+'" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div><a class="video-action" href="'+esc(url)+'" target="_blank" rel="noopener">▶ '+action+'</a>'+('<p class="video-link">'+self.rich(url)+'</p>' if link else '')

    def body(self, blocks, heading_texts=(), videos=True):
        out=[]
        for b in blocks:
            text=self.clean(b)
            if normalized(text) in ('Sekme 1',):continue
            instruction_video=not normalized(text) and 'youtube.com/' in b['text']
            only_video=re.fullmatch(r'\s*https://(?:www\.)?(?:youtube\.com|youtu\.be)/\S+\s*',text)
            if instruction_video:
                url=re.search(r'https://[^\s)]+',b['text']).group()
                out.append(self.video(url,link=False))
            elif only_video and videos:
                out.append(self.video(text.strip(),link=False))
                raw_p=self.text(b)
                if raw_p.startswith('<p '):raw_p='<p class="video-source-url" '+raw_p[3:]
                out.append(raw_p)
            else:
                is_heading=normalized(text) in heading_texts or (len(text)<120 and (re.match(r'^\d+[.)] |^[IVX]+\. ',text) or (text.isupper() and len(text)>4)))
                out.append(self.text(b,'h2' if is_heading else 'p'))
                if videos:
                    for url in re.findall(r'https://(?:www\.)?(?:youtube\.com|youtu\.be)/[^\s)<>]+',text):
                        out.append(self.video(url,link=False))
            if b['images']:out.append('<div class="inline-images">'+''.join(self.image(i) for i in b['images'])+'</div>')
        return ''.join(out)

    def add(self,id,title,body='',parent=None,folder=None,kind='text'):
        if id in self.pages:raise ValueError('Yinelenen sayfa: '+id)
        self.pages[id]={'id':id,'title':title,'body':body,'parent':parent,'folder':folder,'kind':kind}
        if folder:
            cover=self.folders.cover(folder,None)
            if cover:self.pages[id].update(cover=cover['full'],cover_caption=cover.get('caption',''))
        return self.pages[id]

    def cards(self, entries, use_folder_cover=True):
        resolved=[]
        for item in entries:
            id, title, im = item[0], item[1], item[2]
            badge = item[3] if len(item) > 3 else ''
            cov = self.folders.cover(self.pages[id]['folder'],im) if use_folder_cover and id in self.pages and self.pages[id].get('folder') else im
            resolved.append((id,title,cov,badge))
        out=['<div class="cards">']
        for idx,(id,title,im,badge) in enumerate(resolved,1):
            if im:
                srcset = f' srcset="{esc(im["srcset"])}" sizes="(max-width: 760px) 92vw, 44vw"' if im.get('srcset') else ''
                dims = f' width="{im["w"]}" height="{im["h"]}"' if im.get('w') and im.get('h') else ''
                media = '<div class="card-media"><img src="'+esc(im['src'])+'"'+srcset+dims+' alt="" loading="lazy" decoding="async"></div>'
            else:
                media = '<div class="card-monogram" aria-hidden="true"><small>'+f'{idx:02d}'+'</small><strong>'+esc(title)+'</strong></div>'
            badge_html = f'<em class="card-badge">{esc(badge)}</em>' if badge else ''
            out.append('<a class="card'+(' has-monogram' if not im else '')+'" href="#'+esc(id)+'">'+media+'<span>'+esc(title)+'<b aria-hidden="true">↗</b></span>'+badge_html+'</a>')
        return ''.join(out)+'</div>'

    def writing_list(self, entries):
        out = ['<div class="writing-list">']
        for idx, (id, title, _) in enumerate(entries, 1):
            out.append(
                '<a class="writing-row" href="#'+esc(id)+'">'
                '<span class="writing-num" aria-hidden="true">'+f'{idx:02d}'+'</span>'
                '<span class="writing-title">'+esc(title)+'</span>'
                '<span class="writing-arrow" aria-hidden="true">↗</span>'
                '</a>'
            )
        return ''.join(out) + '</div>'

    def latest_gallery_image(self, gal_blocks):
        images = [im for b in gal_blocks for im in b.get('images', []) if im]
        if not images:
            return None
        best_year = None
        best_im = None
        for im in images:
            label = (im.get('caption', '') or '') + ' ' + (im.get('name', '') or '')
            years = [int(y) for y in re.findall(r'\b(199\d|20\d{2})\b', label)]
            if years:
                ymax = max(years)
                if best_year is None or ymax > best_year:
                    best_year = ymax
                    best_im = im
        return best_im or images[0]

    def latest_folder_image(self, folder_rel):
        folder = ROOT / 'icerik' / folder_rel
        cov = self.folders.cover(folder_rel, None)
        if cov:
            return cov
        candidates = []
        gdir = folder / 'Gorseller'
        if gdir.exists():
            candidates.extend(p for p in gdir.iterdir() if p.is_file() and p.suffix.lower() in IMAGES)
        candidates.extend(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in IMAGES and p.stem != 'Kapak')
        imgs = sorted(candidates, key=natural)
        if not imgs:
            return None
        parsed = []
        for p in imgs:
            was_consumed = p.resolve() in self.folders.consumed
            im = self.folders.image(p)
            if not was_consumed:
                self.folders.consumed.discard(p.resolve())
            if im:
                parsed.append(im)
        return self.latest_gallery_image([{'images': [im]} for im in parsed])

    def encrypt_vault_file(self, file_path):
        self.folders.consumed.add(file_path.resolve())
        password = str(self.config.get('experiments_password', '1234'))
        raw = file_path.read_bytes()
        ext = file_path.suffix.lower()
        mime = mimetypes.guess_type(file_path.name)[0] or 'application/octet-stream'
        doc_html = ''
        if ext == '.odt':
            kind = 'doc'
            mime = 'application/vnd.oasis.opendocument.text'
            doc_html = extract_odt_html(file_path)
        elif ext == '.docx':
            kind = 'doc'
            mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            doc_html = extract_docx_html(file_path)
        elif ext == '.txt':
            kind = 'doc'
            mime = 'text/plain; charset=utf-8'
            paras = [esc(p.strip()).replace('\n', '<br>') for p in re.split(r'\n\s*\n', raw.decode('utf-8-sig', errors='replace')) if normalized(p)]
            doc_html = '<div class="vault-prose">' + ''.join(f'<p>{p}</p>' for p in paras) + '</div>'
        elif ext == '.pdf':
            kind = 'pdf'
            mime = 'application/pdf'
        elif ext in IMAGES:
            kind = 'image'
        else:
            kind = 'file'
        meta = {
            'kind': kind,
            'name': file_path.name,
            'title': file_path.stem,
            'ext': ext.lstrip('.').upper() or 'DOSYA',
            'mime': mime,
            'size': len(raw),
            'html': doc_html,
        }
        meta_bytes = json.dumps(meta, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        payload = struct.pack('<I', len(meta_bytes)) + meta_bytes + raw
        digest = sha256(payload + b':' + password.encode('utf-8')).hexdigest()
        salt = sha256(b'zzky-vault-salt-v1:' + digest.encode('ascii')).digest()[:16]
        nonce = sha256(b'zzky-vault-nonce-v1:' + digest.encode('ascii')).digest()[:12]
        key, verify_tag = derive_vault_key(password, salt)
        target = self.assets / (digest[:24] + '.enc')
        if not target.exists():
            target.write_bytes(chacha20_xor(payload, key, nonce))
        self.active_assets.add(target.name)
        size_kb = len(raw) / 1024
        size_label = f'{size_kb / 1024:.1f} MB' if size_kb >= 1024 else f'{max(1, round(size_kb))} KB'
        mode_label = 'Okuma & İndirme' if kind == 'doc' else ('PDF Görüntüleyici' if kind == 'pdf' else 'Şifreli Dosya')
        return (
            '<button type="button" class="vault-item"'
            f' data-vault-src="assets/{esc(target.name)}"'
            f' data-vault-salt="{salt.hex()}"'
            f' data-vault-nonce="{nonce.hex()}"'
            f' data-vault-verify="{verify_tag}"'
            f' data-vault-title="{esc(file_path.stem)}"'
            f' data-vault-name="{esc(file_path.name)}"'
            f' data-vault-ext="{esc(meta["ext"])}"'
            f' data-vault-size="{esc(size_label)}">'
            '<span class="vault-icon" aria-hidden="true">🔒</span>'
            '<span class="vault-meta">'
            f'<strong>{esc(file_path.stem)}</strong>'
            f'<small>{esc(meta["ext"])} · {esc(size_label)} · {esc(mode_label)}</small>'
            '</span>'
            '<span class="vault-cta">Şifre ile aç →</span>'
            '</button>'
        )

    def collect_vault(self, folder_rel):
        vault_dir = ROOT / 'icerik' / folder_rel / 'Sifreli Belgeler'
        if not vault_dir.exists():
            return {}, []
        grouped = {}
        loose = []
        for entry in sorted(vault_dir.iterdir(), key=natural):
            if entry.name.startswith(('~$', '.')) or entry.name in ('OKU.txt', 'ARSIV.txt'):
                continue
            if entry.is_file():
                loose.append(self.encrypt_vault_file(entry))
            elif entry.is_dir():
                items = []
                for sub in sorted(entry.rglob('*'), key=natural):
                    if sub.is_file() and not sub.name.startswith(('~$', '.')) and sub.name not in ('OKU.txt', 'ARSIV.txt'):
                        items.append(self.encrypt_vault_file(sub))
                if items:
                    grouped[normalized(entry.name).casefold()] = (entry.name, items)
        return grouped, loose

    def body_with_vault(self, blocks, heading_texts, folder_rel):
        grouped, loose = self.collect_vault(folder_rel)
        base_html = self.body(blocks, heading_texts)
        total_count = sum(len(v[1]) for v in grouped.values()) + len(loose)
        if not total_count:
            return base_html, 0
        banner = (
            '<div class="vault-banner">'
            '<div class="vault-banner-copy">'
            '<span class="vault-badge">🔒 Şifreli Arşiv</span>'
            f'<span>Bu bölümde şifre korumalı <strong>{total_count} araştırma ve üretim dokümanı</strong> yer alır.</span>'
            '</div>'
            '<button type="button" class="vault-unlock-btn" data-vault-manage>Şifre gir</button>'
            '</div>'
        )
        if not grouped:
            vault_block = '<div class="vault-section"><h3>Şifreli Belgeler</h3><div class="vault-grid">' + ''.join(loose) + '</div></div>'
            return banner + base_html + vault_block, total_count
        parts = re.split(r'(<h2[^>]*>.*?</h2>)', base_html, flags=re.S)
        rebuilt = [parts[0]]
        used_keys = set()
        for i in range(1, len(parts), 2):
            h_tag = parts[i]
            section_chunk = parts[i + 1] if i + 1 < len(parts) else ''
            h_plain = normalized(html.unescape(re.sub(r'<[^>]+>', '', h_tag))).casefold()
            rebuilt.append(h_tag)
            rebuilt.append(section_chunk)
            if h_plain in grouped:
                used_keys.add(h_plain)
                _, buttons = grouped[h_plain]
                rebuilt.append('<div class="vault-inline"><div class="vault-grid">' + ''.join(buttons) + '</div></div>')
        leftover = list(loose)
        for k, (_, buttons) in grouped.items():
            if k not in used_keys:
                leftover.extend(buttons)
        if leftover:
            rebuilt.append('<div class="vault-section"><h3>Ek Şifreli Belgeler</h3><div class="vault-grid">' + ''.join(leftover) + '</div></div>')
        return banner + ''.join(rebuilt), total_count

    def range(self, blocks, start, end=None):
        i=next((i for i,b in enumerate(blocks) if normalized(b['text'])==start),None)
        if i is None:raise ValueError('Kaynak belgede bölüm başlığı bulunamadı: '+start)
        j=next((j for j in range(i+1,len(blocks)) if normalized(blocks[j]['text'])==end),None) if end else len(blocks)
        if j is None:raise ValueError('Kaynak belgede bölüm başlığı bulunamadı: '+end)
        return blocks[i+1:j]

    def gallery(self, blocks, section):
        groups=[]
        for b in blocks:
            for im in b['images']:groups.append({'images':[im],'blocks':[]})
            if normalized(self.clean(b)) and groups:groups[-1]['blocks'].append(b)
        result=[]
        unique={}
        for group in groups:
            key=group['images'][0]['hash']
            if key not in unique or (group['blocks'] and not unique[key]['blocks']):unique[key]=group
        groups=list(unique.values())
        for g in groups:
            caption='\n'.join(self.clean(b) for b in g['blocks'])
            figure=self.image(g['images'][0],caption)
            # Birebir metin kontrolü için künyeler de kaynak kaydına alınır.
            for b in g['blocks']:self.text(b)
            result.append(figure)
        return '<div class="gallery">'+''.join(result)+'</div>'

    def main_pages(self):
        docs={s['id']:self.document(s['source'])['blocks'] for s in self.config['sections']}
        h=docs['home']
        tr=self.range(h,'İÇERİSİ;','INSIDE;'); en=self.range(h,'INSIDE;')
        tr=[b for b in tr if normalized(b['text'])!='(anasayfa metninnın cevirisi)']
        tr=self.folders.blocks('HOME',tr,'Turkce.txt'); en=self.folders.blocks('HOME',en,'English.txt')
        home='<div class="language" role="group" aria-label="Dil"><button data-language="tr" aria-pressed="true">İÇERİSİ;</button><button data-language="en" aria-pressed="false">INSIDE;</button></div><div data-lang="tr" class="prose">'+self.body(tr)+'</div><div data-lang="en" class="prose" hidden>'+self.body(en)+'</div>'
        self.add('home','HOME',home,folder='HOME')

        p=docs['portfolio']; sections=[('sculpture','Sculpture','Pattern'),('pattern','Pattern','Thesis'),('thesis','Thesis','digital'),('digital','digital',None)]
        previews=[]
        for id,title,end in sections:
            part=self.range(p,title,end)
            folder='PORTFOLIO/Yazılar/Tez' if id=='thesis' else 'PORTFOLIO/'+title
            if id in ('sculpture','pattern'):
                part=self.folders.gallery(folder,part)
            elif id=='digital':
                text_part=self.folders.blocks(folder,[b for b in part if not b['images']])
                part=text_part+self.folders.gallery(folder,[b for b in part if b['images']],ROOT/self.config['image_folders']['digital'])
            else:part=self.folders.blocks(folder,part)
            if id in ('sculpture','pattern'):
                body=self.body(self.folders.blocks(folder,[]))+self.gallery(part,id)
            elif id=='digital':
                images=[b for b in part if b['images']]
                others=[b for b in part if not b['images']]
                body=self.body(others)+self.gallery(images,id)
            else:
                body='<div class="prose">'+self.body(part)+'</div>'
                pdf=self.folders.attachment(folder,find_file('zzkyicerik/Portfolyo_Dokuman/*TEZ*.pdf'))
                a=self.asset(pdf.read_bytes(),pdf.name)
                body+='<p class="document-link"><a href="'+a['src']+'" target="_blank" rel="noopener">'+esc(pdf.name)+'</a></p><object class="pdf" data="'+a['src']+'" type="application/pdf" aria-label="Thesis"></object>'
            if id=='thesis':
                self.add('yazilar','Yazılar',parent='portfolio',folder='PORTFOLIO/Yazılar')
                self.add(id,'Tez',body,'yazilar','PORTFOLIO/Yazılar/Tez')
            else:
                self.add(id,title,body,'portfolio','PORTFOLIO/'+title,'gallery')
            preview=next((im for b in part for im in b['images']),None)
            previews.append(('yazilar','Yazılar',preview) if id=='thesis' else (id,title,preview))
        bio=self.range(p,'BIO','(gorseller ayrıntılı sayfalara yonlendirecek)')
        cover_blocks=self.range(p,'(gorseller ayrıntılı sayfalara yonlendirecek)','(ayrıntılı sayfalar)')
        covers=[im for b in cover_blocks for im in b['images']]
        if len(covers)==len(previews):previews=[(id,title,im) for (id,title,_),im in zip(previews,covers)]
        split=next(i for i,b in enumerate(bio) if normalized(b['text'])=='exhibitions attended:')
        text_bio=self.folders.blocks('PORTFOLIO',[b for b in bio[:split] if not b['images']],'Bio.txt')
        bio_blocks=self.folders.blocks('PORTFOLIO',[{**b,'text':'','runs':[]} for b in bio if b['images']],'Portre.txt')
        bio_image=next((im for b in bio_blocks for im in b['images']),None)
        exhibitions=self.folders.blocks('PORTFOLIO',bio[split:],'Sergiler.txt')
        body='<div class="bio">'+(self.image(bio_image) if bio_image else '')+'<div><h2>BIO</h2>'+self.body(text_bio)+'</div></div>'+self.cards(previews)+'<div class="prose exhibitions">'+self.body(exhibitions,('exhibitions attended:',))+'</div>'
        pdf=self.folders.attachment('PORTFOLIO',find_file('zzkyicerik/Portfolyo_Dokuman/*PORTFOLYO*.pdf'));a=self.asset(pdf.read_bytes(),pdf.name)
        body+='<p class="document-link"><a href="'+a['src']+'" target="_blank" rel="noopener">'+esc(pdf.name)+'</a></p>'
        self.add('portfolio','PORTFOLIO',body,folder='PORTFOLIO')

        projects=[]
        writings=[('thesis','Tez',None)]
        project_blocks=docs['projects']
        reality_start=next(i for i,b in enumerate(project_blocks) if normalized(b['text']).startswith('gerçeklik oyunu'))
        gilama_start=next(i for i,b in enumerate(project_blocks) if normalized(b['text']).startswith('gılama manifesto'))
        for id,title,pattern in [('hamleci','Hamleci Konağı','yazilar/HamleciKonagi*.docx'),('gerceklik','gerçeklik oyunu','yazilar/Ger*Oyunu*.docx'),('gilama','gılama manifesto','yazilar/Gılama*.docx'),('biricik','biricik manifesto','yazilar/Biricik*.docx')]:
            blocks=self.document(find_file(pattern))['blocks']
            if id=='gilama':blocks=self.range(blocks,'Gilama','Kavramsal Okuma ve Teorik Bağlantı')
            if id=='gerceklik':
                blocks=self.range(blocks,'1. GERÇEKLİK OYUNU MANİFESTOSU (FELSEFİ VE TEORİK ÇERÇEVE)','2. GERÇEKLİK OYUNU KULLANMA KILAVUZU (SİSTEM KURALLARI VE MEKANİKLER)')
            prefix=''
            if id=='hamleci':blocks=project_blocks[:reality_start]+blocks
            if id=='gerceklik':blocks=project_blocks[reality_start:gilama_start]+blocks
            parent='projects' if id=='gerceklik' else 'yazilar'
            folder='PROJECTS/'+title if id=='gerceklik' else 'PORTFOLIO/Yazılar/'+title
            blocks=self.folders.blocks(folder,blocks)
            self.add(id,title,'<div class="prose">'+prefix+self.body(blocks)+'</div>',parent,folder)
            if id=='gerceklik':
                self.pages[id]['body']='<div class="game-panel"><a class="game-open" href="oyun/index.html" target="_blank" rel="noopener">Gerçeklik Oyunu — oyna ↗</a><iframe class="game-frame" src="oyun/index.html" title="Gerçeklik Oyunu" allow="fullscreen" allowfullscreen></iframe></div>'+self.pages[id]['body']
            im=next((im for b in project_blocks[:reality_start] for im in b['images']),None) if id=='hamleci' else None
            (projects if id=='gerceklik' else writings).append((id,title,im))
        self.pages['yazilar']['body']=self.cards(writings)
        self.add('projects','PROJECTS',self.cards(projects),folder='PROJECTS')

        e=docs['experiments']
        ateliers=self.folders.blocks('EXPERIMENTS/King of Ateliers',self.range(e,'King of Ateliers','King of Labs')); labs=self.folders.blocks('EXPERIMENTS/King of Labs',self.range(e,'King of Labs'))
        self.add('ateliers','King of Ateliers','<div class="prose">'+self.body(ateliers,('Atölye Üretimleri','Nasıl Çalışır?'))+'</div>','experiments','EXPERIMENTS/King of Ateliers')
        self.add('labs','King of Labs','<div class="prose">'+self.body(labs,('Laboratuvar Üretimleri','King of Grape','King of Alcohol','King of Extract','King of Mushroom','King of Compost','Kimlerle çalışıyoruz?'))+'</div>','experiments','EXPERIMENTS/King of Labs')
        at_im=next((i for b in ateliers for i in b['images']),None); lab_im=next((i for b in labs for i in b['images']),None)
        intro=self.folders.blocks('EXPERIMENTS',self.range(e,'experiments','King of Ateliers'))
        self.add('experiments','EXPERIMENTS',self.body(intro)+self.cards([('ateliers','King of Ateliers',at_im),('labs','King of Labs',lab_im)]),folder='EXPERIMENTS')

        o=docs['offerings']; boundary=next(i for i,b in enumerate(o) if normalized(b['text'])=='(gorsellı baslıklar ayrıntılı sayfaya yonlenecek)'); before=o[:boundary]
        chronology_start=next(i for i,b in enumerate(before) if re.match(r'^20\d{2} / ',normalized(b['text'])))
        profile=self.folders.blocks('OFFERINGS/Kiwina Production',before[:chronology_start],'Tanitim.txt')
        profile_body='<div class="prose">'+self.body(profile,('Kiwina Production','Hakkımızda','Uzmanlık Alanları','Kullanılan Programlar'))+'</div>'
        chronology=self.offerings_chronology(self.folders.blocks('OFFERINGS/Kiwina Production',before[chronology_start:],'Etkinlikler.txt'))
        self.add('kiwina','Kiwina Production',profile_body+chronology,'offerings','OFFERINGS/Kiwina Production')
        definitions=[('minifest','cappadocia minifest','(cappadocia minifest)','(ebm’22 x ankara)'),('ebm','ebm’22 x ankara','(ebm’22 x ankara)','(zemi valley)'),('zemi','ZEMI VALLEY','(zemi valley)','(seten yılbası kutlaması)'),('seten','Seten: Yılbaşı','(seten yılbası kutlaması)','(ancient volume)'),('ancient','ANCIENT VOLUME','(ancient volume)','(frog)'),('frog','frog','(frog)','(%13)'),('13','%13','(%13)',None)]
        summary=self.range(o,'(gorsellı baslıklar ayrıntılı sayfaya yonlenecek)','(cappadocia minifest)')
        ims=[i for b in summary for i in b['images']]
        mapping=dict(zip(['13','ancient','frog','zemi','minifest','seten'],ims))
        cards=[]
        for id,title,start,end in definitions:
            part=self.folders.blocks('OFFERINGS/'+title.replace(':',''),self.range(o,start,end))
            body=self.body(part)
            self.add(id,title,'<div class="prose">'+body+'</div>','offerings','OFFERINGS/'+title.replace(':',''))
            preview=mapping.get(id) or next((im for b in part for im in b['images']),None)
            cards.append((id,title,preview))
        self.add('offerings','OFFERINGS',profile_body+self.cards([('kiwina','Kiwina Production',None)]+cards)+chronology,folder='OFFERINGS')
        self.add('store','STORE','<div class="showrooms">'+''.join(self.text(b,'h2') for b in self.folders.blocks('STORE',docs['store']))+'</div>',folder='STORE')
        c=[b for b in docs['contact'] if normalized(b['text'])!='CONTACT']
        c=self.folders.blocks('CONTACT',c)
        self.add('contact','CONTACT','<div class="prose contact">'+self.body(c)+'</div>',folder='CONTACT')

    def folder_pages(self):
        # Bu yolda özgün toplu Word belgelerine erişilmez.
        def blocks(folder,name='Metin.txt'):return self.folders.blocks(folder,[],name)
        def prose(items):return '<div class="prose">'+self.body(items)+'</div>' if items else ''
        def cover(id,title):return (id,title,None)
        def attachment(folder):
            result=''
            for file in sorted((ROOT/'icerik'/folder/'Belgeler').glob('*.pdf')):
                if str(file.relative_to(ROOT)) in self.excluded:continue
                self.folders.consumed.add(file.resolve())
                a=self.asset(file.read_bytes(),file.name)
                result+='<p class="document-link"><a href="'+a['src']+'" target="_blank" rel="noopener">'+esc(file.name)+'</a></p>'
                if folder.endswith('/Tez'):result+='<object class="pdf" data="'+a['src']+'" type="application/pdf" aria-label="Tez"></object>'
            return result
        home='<div class="language" role="group" aria-label="Dil"><button data-language="tr" aria-pressed="true">İÇERİSİ;</button><button data-language="en" aria-pressed="false">INSIDE;</button></div><div data-lang="tr" class="prose home-prose">'+self.body(blocks('HOME','Turkce.txt'))+'</div><div data-lang="en" class="prose home-prose" hidden>'+self.body(blocks('HOME','English.txt'))+'</div>'
        self.add('home','HOME',home,folder='HOME')
        latest_covers={}
        for id,title in [('sculpture','Sculpture'),('pattern','Pattern'),('digital','digital')]:
            folder='PORTFOLIO/'+title
            gal_blocks=self.folders.gallery(folder,[])
            latest_covers[id]=self.latest_gallery_image(gal_blocks)
            body=self.body(blocks(folder))+self.gallery(gal_blocks,id)
            self.add(id,title,body,'portfolio',folder,'gallery')
        self.add('yazilar','Yazılar',parent='portfolio',folder='PORTFOLIO/Yazılar')
        writings=[]
        for id,display_title,folder_title in [
            ('thesis','Tez','Tez'),
            ('biricik','Biricik manifesto','biricik manifesto'),
            ('hamleci','Hamleci Konağı','Hamleci Konağı'),
            ('gilama','Gılama manifesto','gılama manifesto'),
        ]:
            folder='PORTFOLIO/Yazılar/'+folder_title
            self.add(id,display_title,prose(blocks(folder))+attachment(folder),'yazilar',folder)
            writings.append(cover(id,display_title))
        game_folder='PROJECTS/gerçeklik oyunu'
        game_blocks=blocks(game_folder)
        manifesto_link='<p class="document-link">Bu manifestonun etkileşimli çalışma alanını açmak için: <a href="#gerceklik">PROJECTS / gerçeklik oyunu ↗</a></p>'
        manifesto_page=self.add('gerceklik-manifesto','Gerçeklik Oyunu manifesto',prose(game_blocks)+manifesto_link,'yazilar',game_folder)
        manifesto_page['virtual']=True
        writings.append(cover('gerceklik-manifesto','Gerçeklik Oyunu manifesto'))
        self.pages['yazilar']['body']=self.writing_list(writings)
        portraits=blocks('PORTFOLIO','Portre.txt')
        bio_image=next((im for b in portraits for im in b['images']),None)
        portfolio=self.cards([
            ('sculpture','Sculpture',latest_covers['sculpture']),
            ('pattern','Pattern',latest_covers['pattern']),
            ('digital','digital',latest_covers['digital']),
            ('yazilar','Yazılar',None,f'{len(writings)} metin'),
        ], use_folder_cover=False)
        portfolio+='<div class="bio">'+(self.image(bio_image) if bio_image else '')+'<div><h2>BIO</h2>'+self.body(blocks('PORTFOLIO','Bio.txt'))+'</div></div>'
        portfolio+='<div class="prose exhibitions">'+self.body(blocks('PORTFOLIO','Sergiler.txt'),('exhibitions attended:',))+'</div>'+attachment('PORTFOLIO')
        self.add('portfolio','PORTFOLIO',portfolio,folder='PORTFOLIO')

        self.add('gerceklik','gerçeklik oyunu',self.game_panel()+prose(game_blocks),'projects',game_folder)
        project_cards=[('gerceklik','gerçeklik oyunu',None)]
        for pid,ptitle in [('gilama-led','gılama led'),('urgup-gilamasi','ürgüp gılaması')]:
            pfolder='PROJECTS/'+ptitle
            if (ROOT/'icerik'/pfolder).exists():
                pblocks=blocks(pfolder) if (ROOT/'icerik'/pfolder/'Metin.txt').exists() else []
                self.add(pid,ptitle,prose(pblocks),'projects',pfolder)
                pcover=self.latest_folder_image(pfolder)
                project_cards.append((pid,ptitle,pcover))
        self.add('projects','PROJECTS',self.cards(project_cards),folder='PROJECTS')

        exp_vault_counts={}
        for id,title,headings in [('ateliers','King of Ateliers',('Atölye Üretimleri','Nasıl Çalışır?')),('labs','King of Labs',('Laboratuvar Üretimleri','King of Grape','King of Alcohol','King of Extract','King of Mushroom','King of Compost','Kimlerle çalışıyoruz?'))]:
            folder='EXPERIMENTS/'+title
            sec_html, vcount = self.body_with_vault(blocks(folder),headings,folder)
            exp_vault_counts[id]=vcount
            self.add(id,title,'<div class="prose">'+sec_html+'</div>','experiments',folder)
        exp_lead_html, root_vcount = self.body_with_vault(blocks('EXPERIMENTS'),(),'EXPERIMENTS')
        exp_cards=[
            ('ateliers','King of Ateliers',None,f'🔒 {exp_vault_counts["ateliers"]} şifreli belge' if exp_vault_counts.get('ateliers') else ''),
            ('labs','King of Labs',None,f'🔒 {exp_vault_counts["labs"]} şifreli belge' if exp_vault_counts.get('labs') else ''),
        ]
        self.add('experiments','EXPERIMENTS',self.cards(exp_cards)+'<div class="prose section-lead-prose">'+exp_lead_html+'</div>',folder='EXPERIMENTS')
        profile='<div class="prose">'+self.body(blocks('OFFERINGS/Kiwina Production','Tanitim.txt'),('Kiwina Production','Hakkımızda','Uzmanlık Alanları','Kullanılan Programlar'))+'</div>'
        chronology=self.offerings_chronology(blocks('OFFERINGS/Kiwina Production','Etkinlikler.txt'))
        self.add('kiwina','Kiwina Production',profile+chronology,'offerings','OFFERINGS/Kiwina Production')
        cards=[cover('kiwina','Kiwina Production')]
        for id,title in [('minifest','cappadocia minifest'),('ebm','ebm’22 x ankara'),('zemi','ZEMI VALLEY'),('seten','Seten: Yılbaşı'),('ancient','ANCIENT VOLUME'),('frog','frog'),('13','%13')]:
            folder='OFFERINGS/'+title.replace(':','')
            self.add(id,title,prose(blocks(folder)),'offerings',folder)
            cards.append(cover(id,title))
        offerings_lead='<div class="offerings-summary"><p>Sahne tasarımı, görsel-işitsel prodüksiyon, projection mapping ve etkileşimli mekân kurguları. Tüm tanıtım ve 2020–2023 etkinlik kronolojisi <a href="#kiwina">Kiwina Production ↗</a> sayfasındadır.</p></div>'
        self.add('offerings','OFFERINGS',offerings_lead+self.cards(cards),folder='OFFERINGS')

        store_items = blocks('STORE')
        showroom_cards = []
        store_slug_map = {
            'gılamaled show room': 'store-gilamaled',
            'orgonit show room': 'store-orgonit',
            '3d prınt market(aztek dudugu,tarak calgı,kashaka) show room': 'store-3d-print-market',
        }
        for idx, sb in enumerate(store_items):
            stitle = normalized(self.clean(sb))
            if not stitle:
                continue
            sid = store_slug_map.get(stitle.casefold(), 'store-' + slug(stitle))
            sfolder = 'STORE/' + stitle
            sdir = ROOT / 'icerik' / sfolder
            model_attrs = ''
            sim_files = []
            if sdir.exists():
                mdir = sdir / 'Model'
                if mdir.exists():
                    sim_files = sorted([p for p in mdir.glob('*.sim.bin') if p.is_file()], key=natural)
                    bark_files = sorted([p for p in mdir.glob('*_bark.*') if p.is_file() and p.suffix.lower() in IMAGES], key=natural)
                    if sim_files:
                        sf = sim_files[0]
                        self.folders.consumed.add(sf.resolve())
                        sa = self.asset(sf.read_bytes(), sf.name)
                        model_attrs += f' data-sim-src="{esc(sa["src"])}"'
                    if bark_files:
                        bf = bark_files[0]
                        self.folders.consumed.add(bf.resolve())
                        ba = self.asset(bf.read_bytes(), bf.name, False)
                        model_attrs += f' data-bark-src="{esc(ba["src"])}"'
                model_files = sorted(
                    [p for p in sdir.rglob('*') if p.is_file() and p.suffix.lower() in ('.glb', '.ply')],
                    key=natural
                )
                if model_files:
                    mf = model_files[0]
                    self.folders.consumed.add(mf.resolve())
                    ma = self.asset(mf.read_bytes(), mf.name)
                    model_attrs += f' data-model-src="{esc(ma["src"])}" data-model-ext="{esc(mf.suffix.lower().lstrip("."))}"'
                sblocks = blocks(sfolder) if (sdir / 'Metin.txt').exists() else []
                hero_cls = 'showroom-hero showroom-hero-sim' if sim_files else 'showroom-hero'
                detail_attrs = model_attrs + (' data-sim-detail="true"' if sim_files else ' aria-hidden="true"')
                stage = (
                    f'<div class="{hero_cls}">'
                    f'<div class="spatial-slot spatial-store spatial-store-detail" data-spatial="store" data-store-index="{idx}"{detail_attrs}></div>'
                    '</div>'
                )
                self.add(sid, stitle, stage + prose(sblocks), 'store', sfolder)
            h2_html = self.text(sb, 'h2')
            showroom_cards.append(
                '<article class="showroom-card">'
                f'<div class="spatial-slot spatial-store" data-spatial="store" data-store-index="{idx}"{model_attrs} aria-hidden="true"></div>'
                '<div class="showroom-body">'
                f'<span class="showroom-index">0{idx + 1} / SHOWROOM</span>'
                + h2_html +
                '<div class="showroom-actions">'
                + (f'<a class="showroom-enter" href="#{esc(sid)}">Showroom’u aç ↗</a>' if sid in self.pages else '')
                + '<a class="showroom-inquire" href="#contact">İletişim ↗</a>'
                '</div></div></article>'
            )
        self.add('store','STORE','<div class="showrooms">'+''.join(showroom_cards)+'</div>',folder='STORE')
        c=blocks('CONTACT')
        self.add('contact','CONTACT','<div class="prose contact">'+self.body(c)+'</div>',folder='CONTACT')

    def game_panel(self):
        remote=self.config.get('game',{}).get('published_url','')
        if remote and urlparse(remote).scheme!='https':raise ValueError('Oyun yayın adresi https olmalı.')
        enabled=self.config.get('game',{}).get('published',False)
        src=remote if enabled else 'oyun/index.html'
        buttons='<a class="game-open" href="'+esc(src)+'" target="_blank" rel="noopener">Gerçeklik Oyunu — oyna ↗</a>'
        if remote:
            buttons+='<div class="game-versions"><button type="button" data-game-src="'+esc(remote)+'">Güncel yayın</button><button type="button" data-game-src="oyun/index.html">Yerel sürüm</button></div>'
        note='' if enabled else '<p class="game-status">Yerel sürüm açık. Güncel yayına ulaşılamadığında bu sürümü kullanabilirsiniz.</p>'
        return '<div class="game-panel">'+buttons+note+'<iframe class="game-frame" src="'+esc(src)+'" title="Gerçeklik Oyunu" allow="fullscreen" allowfullscreen></iframe></div>'

    def additions(self):
        # Eklenen alt klasörler de aynı turda işlenir; künyeler alt sayfa olmaz.
        processed=set()
        while pending:=[p for p in self.pages.values() if p['id'] not in processed]:
            page=pending[0]; processed.add(page['id'])
            if page.get('virtual'):continue
            folder=self.folders.folder(page['folder'])
            known_folders={(ROOT/'icerik'/p['folder']).resolve() for p in self.pages.values()}
            primary=folder/'Metin.txt'
            if page['id'] in ('yazilar','projects','offerings'):
                intro=self.body(self.folders.blocks(page['folder'],[]))
                if intro:page['body']='<div class="prose">'+intro+'</div>'+page['body']
            paths=list(folder.iterdir())
            for name in ('Gorseller','Belgeler'):
                if (folder/name).exists():paths+=list((folder/name).iterdir())
            image_paths=sorted([p for p in paths if p.suffix.lower() in IMAGES],key=natural)
            figs=[]
            page_images=set(re.findall(r'assets/([a-f0-9]{24})',page['body']))
            for file in image_paths:
                if file.resolve() in self.folders.consumed or str(file.relative_to(ROOT)) in self.excluded:continue
                digest=sha256(file.read_bytes()).hexdigest()
                if digest[:24] in page_images:continue
                image=self.folders.image(file)
                figs.append(self.image(image));page_images.add(digest[:24])
            if figs:page['body']+='<div class="gallery">'+''.join(figs)+'</div>'
            sibling_stems={(p.parent,p.stem) for p in image_paths}
            cards=[]
            files=sorted([p for p in paths if p.is_file()],key=natural)
            for file in files:
                if file.resolve() in self.folders.consumed or str(file.relative_to(ROOT)) in self.excluded:continue
                if file.name.startswith(('~$','.')) or file.name in ('OKU.txt','KAYNAKLAR.txt'):continue
                if (file.parent,file.stem) in sibling_stems:continue
                if file.suffix.lower()=='.pdf':
                    a=self.asset(file.read_bytes(),file.name)
                    page['body']+='<p class="document-link"><a target="_blank" rel="noopener" href="'+a['src']+'">'+esc(file.name)+'</a></p>'
                    continue
                if file.stem == 'Metin' and file.suffix.lower() == '.odt':
                    self.folders.consumed.add(file.resolve())
                    page['body'] += extract_odt_html(file)
                    continue
                if file.suffix.lower() not in ('.docx','.txt','.odt'):continue
                # Aynı adlı Word/ODT varsa metin kopyası ayrıca sayfa üretmez.
                if file.suffix.lower()=='.txt' and (file.with_suffix('.docx').exists() or file.with_suffix('.odt').exists()):continue
                if not file.stat().st_size:continue
                child_folder=folder/file.stem
                if child_folder.resolve() in known_folders:continue
                id=page['id']+'/'+slug(file.stem)
                if file.suffix.lower()=='.odt':
                    self.folders.consumed.add(file.resolve())
                    sub_body = extract_odt_html(file)
                elif file.suffix.lower()=='.docx':
                    blocks=self.document(file)['blocks']
                    sub_body = '<div class="prose">'+self.body(blocks)+'</div>'
                else:
                    blocks=self.folders.blocks(page['folder'],[],file.name)
                    sub_body = '<div class="prose">'+self.body(blocks)+'</div>'
                self.add(id,file.stem,sub_body,page['id'],page['folder']+'/'+file.stem)
                cards.append((id,file.stem,None));known_folders.add(child_folder.resolve())
            for child in sorted([p for p in folder.iterdir() if p.is_dir()],key=natural):
                if child.resolve() in known_folders or child.name in ('Gorseller','Belgeler','Sifreli Belgeler','Model'):continue
                if child.name.startswith('.') or (child/'ARSIV.txt').exists():continue
                if not any(p.suffix.lower() in IMAGES|{'.txt','.docx','.pdf','.odt','.glb','.ply','.bin'} and p.name!='OKU.txt' for p in child.rglob('*')):continue
                id=page['id']+'/'+slug(child.name)
                blocks=[]
                child_rel=str(child.relative_to(ROOT/'icerik'))
                if (child/'Metin.txt').exists() or (child/'Metin.docx').exists():blocks=self.folders.blocks(child_rel,[])
                self.add(id,child.name,'<div class="prose">'+self.body(blocks)+'</div>',page['id'],child_rel)
                cards.append((id,child.name,self.latest_folder_image(child_rel)))
            if cards:
                if page['id']=='yazilar':page['body']+=self.writing_list(cards)
                else:page['body']+=self.cards(cards)
            if page.get('parent') in ('projects','store'):
                stripped_body = re.sub(r'<div class="showroom-hero">.*?</div>', '', page['body'], flags=re.S)
                stripped_body = re.sub(r'<div class="prose">\s*</div>', '', stripped_body).strip()
                if not stripped_body:
                    label = 'Bu projenin metin, fotoğraf ve teknik arşivi klasörüne eklendiğinde otomatik olarak burada yayımlanır.' if page.get('parent')=='projects' else 'Bu showroom’un ürün görselleri, açıklamaları ve 3D modelleri klasörüne eklendiğinde otomatik olarak burada yayımlanır.'
                    page['body']+='<div class="empty-stage"><span class="empty-stage-tag">Hazırlık Aşamasında</span><p>'+label+'</p></div>'
            info=folder/'OKU.txt'
            if self.folders.initialize and not info.exists():
                info.write_text('Bu klasör: '+page['title']+'\n\nMetinler: bu klasördeki txt dosyaları. Metin içindeki [GÖRSEL: ...] satırları görselin yerini belirler.\nGörseller: Gorseller klasörü. Aynı adlı txt veya docx dosyası görselin künyesidir. Kaynakta künye yoksa dosyası boştur.\nKapak adlı görsel bölüm kartında kullanılır.\nYeni yazı: bu klasöre yeni adlı txt veya docx koyun ya da yeni bir alt klasör açıp içine Metin.txt koyun.\nMetinleri paragraf aralarında boş satır bırakarak yazın. Mevcut txt yerine aynı adlı docx kullanılırsa Word önceliklidir.\nDeğişikliklerden sonra Siteyi Hazirla dosyasını çalıştırın veya Siteyi Izle ile otomatik hazırlamayı açık tutun.\n',encoding='utf-8')

    def finish(self):
        # Menü ve içerik aynı sayfa kayıtlarından hazırlanır.
        self.prepare_game()
        roots=[s['id'] for s in self.config['sections']]
        data={'roots':roots,'pages':self.pages}
        serialized=json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
        (self.output/'data.js').write_text('window.ZZKY_DATA='+serialized+';\n',encoding='utf-8')
        shutil.copytree(ROOT/'site-tasarimi',self.output,dirs_exist_ok=True)
        game=ROOT/'oyun-kaynak/cikti'
        if game.exists():shutil.copytree(game,self.output/'oyun',dirs_exist_ok=True)
        (self.output/'.nojekyll').write_text('')
        report={'pages':len(self.pages),'text_records':len(self.ledger),'sources':{k:v['sha256'] for k,v in self.documents.items()},'texts':self.ledger,'instructions':self.instructions,'assets':sorted(self.active_assets),'optimized_images':Image is not None}
        (ROOT/'inceleme').mkdir(parents=True,exist_ok=True)
        (ROOT/'inceleme/son-hazirlama-kaydi.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
        print(f"Hazır: {self.output}\n{len(self.pages)} sayfa, {len(self.active_assets)} dosya. Kaynaklar değiştirilmedi; dosya silinmedi.")
        if Image is None:print('Görseller özgün boyutlarında kopyalandı. Küçük kopyalar için isteğe bağlı Pillow kurulabilir.')

    def prepare_game(self):
        source=ROOT/'oyun-github/src'
        if not source.exists():return
        digest=sha256()
        def record(folder):
            for file in sorted(folder.iterdir(),key=lambda p:p.name):
                if file.is_dir():record(file)
                else:
                    digest.update(file.relative_to(ROOT/'oyun-github').as_posix().encode())
                    digest.update(file.read_bytes())
        record(source)
        stamp=ROOT/'oyun-kaynak/cikti/kaynak-surumu.json'
        if stamp.exists() and json.loads(stamp.read_text()).get('sha256')==digest.hexdigest():return
        node=shutil.which('node')
        bundled=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node'
        if bundled.exists():node=str(bundled)
        if not node:raise ValueError('Oyun kodu değişti; hazırlamak için Node.js gerekiyor. Eski oyun korunuyor.')
        print('Değişen oyun kodu yerel sürüme aktarılıyor…')
        subprocess.run([node,str(ROOT/'oyun-kaynak/hazirla.mjs')],cwd=ROOT/'oyun-kaynak',check=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=ROOT/'site-kaynaklari.json')
    parser.add_argument('--output',type=Path,default=ROOT/'site')
    parser.add_argument('--klasorleri-doldur',action='store_true',help='İlk içerik aktarımı; var olan düzenlenebilir dosyaları değiştirmez.')
    args=parser.parse_args()
    config=json.loads(args.config.read_text(encoding='utf-8'))
    builder=Builder(config,args.output.resolve(),args.klasorleri_doldur)
    if config.get('folder_content') and not args.klasorleri_doldur:builder.folder_pages()
    else:builder.main_pages()
    builder.additions();builder.finish()

if __name__=='__main__':
    try:main()
    except Exception as error:
        print('Hazırlama durdu: '+str(error),file=sys.stderr)
        sys.exit(1)
