"""Sayfa klasörlerindeki düzenlenebilir metin, görsel ve künyeleri okur.

İlk aktarım açıkça --klasorleri-doldur ile yapılır; normal hazırlama mevcut
dosyaların hiçbirini yeniden yazmaz. Özgün Word belgeleri arşiv olarak kalır.
"""
from pathlib import Path
from hashlib import sha256
import json
import re
import shutil
import unicodedata

IMAGES = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.tif', '.tiff'}


def natural(path):
    return [int(v) if v.isdigit() else v.casefold() for v in re.split(r'(\d+)', path.name)]


def filename(value):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', ' ', unicodedata.normalize('NFC', value))
    return re.sub(r'\s+', ' ', value).strip(' .')[:85] or 'gorsel'


class FolderContent:
    def __init__(self, builder, root, initialize=False):
        self.builder, self.root, self.initialize = builder, root, initialize
        self.consumed = set()
        self.captions = {}
        self.manifest = {}

    def folder(self, relative):
        folder = self.root / 'icerik' / relative
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    def image(self, path):
        if str(path.relative_to(self.root)) in self.builder.excluded:
            return None
        self.consumed.add(path.resolve())
        result = self.builder.asset(path.read_bytes(), path.name, True)
        result['name'] = path.name
        result['caption'] = self.caption(path)
        return result

    def caption(self, path):
        word, txt = path.with_suffix('.docx'), path.with_suffix('.txt')
        if word.exists():
            self.consumed.add(word.resolve())
            return '\n'.join(self.builder.clean(b) for b in self.builder.document(word)['blocks'])
        if txt.exists():
            self.consumed.add(txt.resolve())
            return txt.read_text(encoding='utf-8-sig').rstrip('\n')
        return ''

    def export_image(self, image, folder, title, caption='', index=None):
        photos = folder / 'Gorseller'
        photos.mkdir(exist_ok=True)
        digest = image['hash']
        key = (str(folder), digest)
        if key in self.manifest:
            return self.manifest[key]
        raw, original_name = self.builder.original_assets[digest]
        number = index or (len(list(photos.glob('*'))) // 2 + 1)
        label = caption.splitlines()[0] if caption else title
        target = photos / (f'{number:03d} - {filename(label)}' + Path(original_name).suffix.lower())
        if target.exists() and sha256(target.read_bytes()).hexdigest() != digest:
            target = target.with_name(target.stem + '-' + digest[:8] + target.suffix)
        if not target.exists():
            target.write_bytes(raw)
        if not target.with_suffix('.txt').exists():
            target.with_suffix('.txt').write_text(caption, encoding='utf-8')
        relative = target.relative_to(folder).as_posix()
        self.manifest[key] = relative
        return relative

    def blocks(self, relative, fallback, name='Metin.txt'):
        folder = self.folder(relative)
        source = folder / name
        word = source.with_suffix('.docx')
        if self.initialize and not source.exists() and not word.exists():
            paragraphs, links = [], []
            for block in fallback:
                text = self.builder.clean(block)
                if not text.strip() and 'youtube.com/' in block['text']:
                    match = re.search(r'https://[^\s)]+', block['text'])
                    if match: text = match.group()
                if text.strip() and text.strip() != 'Sekme 1':
                    paragraphs.append(text)
                if block['source'].endswith('/offerings.docx'):
                    links.extend(block.get('links', []))
                for image in block['images']:
                    ref = self.export_image(image, folder, folder.name)
                    paragraphs.append('[GÖRSEL: ' + ref + ']')
            source.write_text('\n\n'.join(paragraphs), encoding='utf-8')
            if links:
                source.with_suffix('.baglantilar.json').write_text(json.dumps(dict(links), ensure_ascii=False, indent=2), encoding='utf-8')
        if word.exists():
            self.consumed.add(word.resolve())
            blocks = self.builder.document(word)['blocks']
        elif source.exists():
            self.consumed.add(source.resolve())
            text = source.read_text(encoding='utf-8-sig').replace('\r\n', '\n')
            link_file = source.with_suffix('.baglantilar.json')
            links = list(json.loads(link_file.read_text(encoding='utf-8')).items()) if link_file.exists() else []
            blocks = [self.block(value, source, i, links) for i, value in enumerate(re.split(r'\n\s*\n', text), 1) if value.strip()]
            self.builder.documents[str(source.relative_to(self.root))] = {'sha256': sha256(source.read_bytes()).hexdigest(), 'blocks': blocks}
        else:
            if self.builder.config.get('folder_content'):
                raise ValueError(f'Sayfa metni bulunamadı: {source}. Yedeği geri koyun veya boş dosya oluşturun.')
            return fallback
        result = []
        for block in blocks:
            marker = re.fullmatch(r'\s*\[GÖRSEL: (.+)\]\s*', block['text'])
            if marker:
                image_path = (folder / marker.group(1)).resolve()
                if not image_path.is_relative_to(folder.resolve()):
                    raise ValueError('Görsel yolu sayfa klasörünün dışında: ' + marker.group(1))
                if not image_path.is_file():
                    raise ValueError('Metinde adı geçen görsel bulunamadı: ' + str(image_path))
                image = self.image(image_path)
                result.append({**block, 'text': '', 'runs': [], 'images': [image] if image else []})
            else:
                result.append(block)
        return result

    @staticmethod
    def block(text, path, number=1, links=()):
        return {'text': text, 'runs': [{'text': text, 'red': False, 'bold': False, 'italic': False}], 'images': [], 'links': links, 'source': str(path), 'paragraph': number}

    def gallery(self, relative, fallback, extra_folder=None):
        folder = self.folder(relative)
        photos = folder / 'Gorseller'
        if self.initialize and not (folder / 'galeri.json').exists():
            groups = {}
            current = None
            for block in fallback:
                for image in block['images']:
                    current = {'image': image, 'captions': []}
                    previous = groups.get(image['hash'])
                    if not previous or not previous['captions']: groups[image['hash']] = current
                if current and self.builder.clean(block).strip(): current['captions'].append(self.builder.clean(block))
            for n, group in enumerate(groups.values(), 1):
                self.export_image(group['image'], folder, folder.name, '\n'.join(group['captions']), n)
            if extra_folder:
                for file in sorted(extra_folder.iterdir(), key=natural):
                    if file.suffix.lower() not in IMAGES: continue
                    rel = str(file.relative_to(self.root))
                    digest = sha256(file.read_bytes()).hexdigest()
                    if digest in groups or self.builder.equivalents.get(rel) in groups or rel in self.builder.excluded: continue
                    image = self.builder.asset(file.read_bytes(), file.name, True)
                    self.export_image(image, folder, file.stem, file.stem)
            (folder / 'galeri.json').write_text(json.dumps({'siralama': 'dosya-adi', 'aciklama': 'Gorseller klasöründeki görseller doğal dosya adı sırasıyla gösterilir; aynı adlı txt veya docx künyedir.'}, ensure_ascii=False, indent=2), encoding='utf-8')
            (folder / 'Metin.txt').touch(exist_ok=True)
        if not (folder / 'galeri.json').exists():
            return fallback
        blocks = []
        for file in sorted(photos.iterdir(), key=natural):
            if file.suffix.lower() not in IMAGES: continue
            image = self.image(file)
            if not image: continue
            blocks.append({**self.block('', file), 'images': [image]})
            if image['caption']: blocks.append(self.block(image['caption'], file.with_suffix('.txt')))
        return blocks

    def attachment(self, relative, original):
        folder = self.folder(relative) / 'Belgeler'
        target = folder / original.name
        if self.initialize and not target.exists():
            folder.mkdir(exist_ok=True)
            shutil.copyfile(original, target)
        if target.exists():
            self.consumed.add(target.resolve())
            return target
        return original

    def cover(self, relative, fallback):
        folder = self.folder(relative)
        covers = [p for p in folder.iterdir() if p.stem == 'Kapak' and p.suffix.lower() in IMAGES]
        if len(covers) > 1:
            raise ValueError('Birden çok Kapak görseli var: ' + str(folder))
        if self.initialize and not covers and fallback:
            data, name = self.builder.original_assets[fallback['hash']]
            target = folder / ('Kapak' + Path(name).suffix.lower())
            target.write_bytes(data)
            target.with_suffix('.txt').write_text('', encoding='utf-8')
            covers = [target]
        if covers:
            return self.image(covers[0])
        return fallback
