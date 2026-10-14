#!/usr/bin/env python3
"""Word kaynaklarını değiştirmeden, sunucu gerektirmeyen site çıktısı hazırlar."""
from pathlib import Path
from hashlib import sha256
from io import BytesIO
from urllib.parse import urlparse, parse_qs
import argparse
import html
import json
import re
import shutil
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
            full = self.assets/(digest[:24]+'.webp')
            thumb = self.assets/(digest[:24]+'-kucuk.webp')
            if not full.exists() or not thumb.exists():
                with Image.open(BytesIO(content)) as opened:
                    im = ImageOps.exif_transpose(opened).convert('RGB')
                    im.thumbnail((2000,2000))
                    im.save(full, 'WEBP',quality=88)
                    im.thumbnail((720,720))
                    im.save(thumb,'WEBP',quality=84)
            self.active_assets.update([full.name,thumb.name])
            return {'src':'assets/'+thumb.name,'full':'assets/'+full.name,'hash':digest}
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
        targets={label:target for label,target in links if urlparse(target).scheme in ('http','https','mailto')}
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
        links=block.get('links',()) if block['source'].endswith('/offerings.docx') or 'icerik/' in block['source'] else ()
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
        image='<img src="'+esc(im['src'])+'" alt="'+esc(alt)+'" loading="lazy" decoding="async">'
        if route:image='<a href="#'+esc(route)+'">'+image+'</a>'
        else:image='<button class="art" data-full="'+esc(im['full'])+'" data-caption="'+esc(caption)+'" aria-label="Görseli büyüt">'+image+'</button>'
        return '<figure>'+image+('<figcaption>'+esc(caption)+'</figcaption>' if caption else '')+'</figure>'

    def video(self, url, label=None, link=True):
        parsed=urlparse(url);qs=parse_qs(parsed.query)
        vid=qs.get('v',[None])[0]
        if '/shorts/' in parsed.path:vid=parsed.path.rsplit('/',1)[-1]
        if parsed.netloc=='youtu.be':vid=parsed.path.strip('/')
        if vid and re.fullmatch(r'[\w-]{11}',vid):embed='https://www.youtube-nocookie.com/embed/'+vid+('?list='+qs['list'][0] if qs.get('list') else '')
        elif qs.get('list'):embed='https://www.youtube-nocookie.com/embed/videoseries?list='+qs['list'][0]
        else:return '<p class="video-link">'+self.rich(url)+'</p>'
        embed+=('&' if '?' in embed else '?')+'playsinline=1'
        action='YouTube’da oynatma listesini aç ↗' if not vid else 'YouTube’da videoyu aç ↗'
        return '<div class="video"><iframe loading="lazy" src="'+esc(embed)+'" title="'+esc(label or 'YouTube')+'" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div><a class="video-action" href="'+esc(url)+'" target="_blank" rel="noopener">▶ '+action+'</a>'+('<p class="video-link">'+self.rich(url)+'</p>' if link else '')

    def body(self, blocks, heading_texts=(), videos=True):
        out=[]
        for b in blocks:
            text=self.clean(b)
            if normalized(text) in ('Sekme 1',):continue
            instruction_video=not normalized(text) and 'youtube.com/' in b['text']
            only_video=re.fullmatch(r'\s*https://(?:www\.)?(?:youtube\.com|youtu\.be)/\S+\s*',text)
            if instruction_video:
                url=re.search(r'https://[^\s)]+',b['text']).group()
                out.append(self.video(url))
            elif only_video and videos:
                out.append(self.video(text.strip(),link=False))
                out.append(self.text(b))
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

    def cards(self, entries):
        entries=[(id,title,self.folders.cover(self.pages[id]['folder'],im) if id in self.pages else im) for id,title,im in entries]
        return '<div class="cards">'+''.join('<a class="card" href="#'+esc(id)+'">'+('<img src="'+esc(im['src'])+'" alt="" loading="lazy">' if im else '')+'<span>'+esc(title)+'<b aria-hidden="true">↗</b></span></a>' for id,title,im in entries)+'</div>'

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
        home='<div class="language" role="group" aria-label="Dil"><button data-language="tr" aria-pressed="true">İÇERİSİ;</button><button data-language="en" aria-pressed="false">INSIDE;</button></div><div data-lang="tr" class="prose">'+self.body(blocks('HOME','Turkce.txt'))+'</div><div data-lang="en" class="prose" hidden>'+self.body(blocks('HOME','English.txt'))+'</div>'
        self.add('home','HOME',home,folder='HOME')
        for id,title in [('sculpture','Sculpture'),('pattern','Pattern'),('digital','digital')]:
            folder='PORTFOLIO/'+title
            body=self.body(blocks(folder))+self.gallery(self.folders.gallery(folder,[]),id)
            self.add(id,title,body,'portfolio',folder,'gallery')
        self.add('yazilar','Yazılar',parent='portfolio',folder='PORTFOLIO/Yazılar')
        writings=[]
        for id,title in [('thesis','Tez'),('hamleci','Hamleci Konağı'),('gilama','gılama manifesto'),('biricik','biricik manifesto')]:
            folder='PORTFOLIO/Yazılar/'+title
            self.add(id,title,prose(blocks(folder))+attachment(folder),'yazilar',folder)
            writings.append(cover(id,title))
        self.pages['yazilar']['body']=self.cards(writings)
        portraits=blocks('PORTFOLIO','Portre.txt')
        bio_image=next((im for b in portraits for im in b['images']),None)
        portfolio='<div class="bio">'+(self.image(bio_image) if bio_image else '')+'<div><h2>BIO</h2>'+self.body(blocks('PORTFOLIO','Bio.txt'))+'</div></div>'
        portfolio+=self.cards([cover('sculpture','Sculpture'),cover('pattern','Pattern'),cover('yazilar','Yazılar'),cover('digital','digital')])
        portfolio+='<div class="prose exhibitions">'+self.body(blocks('PORTFOLIO','Sergiler.txt'),('exhibitions attended:',))+'</div>'+attachment('PORTFOLIO')
        self.add('portfolio','PORTFOLIO',portfolio,folder='PORTFOLIO')
        folder='PROJECTS/gerçeklik oyunu'
        self.add('gerceklik','gerçeklik oyunu',self.game_panel()+prose(blocks(folder)),'projects',folder)
        self.add('projects','PROJECTS',self.cards([cover('gerceklik','gerçeklik oyunu')]),folder='PROJECTS')
        for id,title,headings in [('ateliers','King of Ateliers',('Atölye Üretimleri','Nasıl Çalışır?')),('labs','King of Labs',('Laboratuvar Üretimleri','King of Grape','King of Alcohol','King of Extract','King of Mushroom','King of Compost','Kimlerle çalışıyoruz?'))]:
            folder='EXPERIMENTS/'+title
            self.add(id,title,'<div class="prose">'+self.body(blocks(folder),headings)+'</div>','experiments',folder)
        self.add('experiments','EXPERIMENTS',self.body(blocks('EXPERIMENTS'))+self.cards([cover('ateliers','King of Ateliers'),cover('labs','King of Labs')]),folder='EXPERIMENTS')
        profile='<div class="prose">'+self.body(blocks('OFFERINGS/Kiwina Production','Tanitim.txt'),('Kiwina Production','Hakkımızda','Uzmanlık Alanları','Kullanılan Programlar'))+'</div>'
        chronology=self.offerings_chronology(blocks('OFFERINGS/Kiwina Production','Etkinlikler.txt'))
        self.add('kiwina','Kiwina Production',profile+chronology,'offerings','OFFERINGS/Kiwina Production')
        cards=[cover('kiwina','Kiwina Production')]
        for id,title in [('minifest','cappadocia minifest'),('ebm','ebm’22 x ankara'),('zemi','ZEMI VALLEY'),('seten','Seten: Yılbaşı'),('ancient','ANCIENT VOLUME'),('frog','frog'),('13','%13')]:
            folder='OFFERINGS/'+title.replace(':','')
            self.add(id,title,prose(blocks(folder)),'offerings',folder)
            cards.append(cover(id,title))
        self.add('offerings','OFFERINGS',profile+self.cards(cards)+chronology,folder='OFFERINGS')
        self.add('store','STORE','<div class="showrooms">'+''.join(self.text(b,'h2') for b in blocks('STORE'))+'</div>',folder='STORE')
        self.add('contact','CONTACT','<div class="prose contact">'+self.body(blocks('CONTACT'))+'</div>',folder='CONTACT')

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
                if file.suffix.lower() not in ('.docx','.txt'):continue
                # Aynı adlı Word varsa metin kopyası ayrıca sayfa üretmez.
                if file.suffix.lower()=='.txt' and file.with_suffix('.docx').exists():continue
                if not file.stat().st_size:continue
                child_folder=folder/file.stem
                if child_folder.resolve() in known_folders:continue
                id=page['id']+'/'+slug(file.stem)
                if file.suffix.lower()=='.docx':blocks=self.document(file)['blocks']
                else:blocks=self.folders.blocks(page['folder'],[],file.name)
                self.add(id,file.stem,'<div class="prose">'+self.body(blocks)+'</div>',page['id'],page['folder']+'/'+file.stem)
                cards.append((id,file.stem,None));known_folders.add(child_folder.resolve())
            for child in sorted([p for p in folder.iterdir() if p.is_dir()],key=natural):
                if child.resolve() in known_folders or child.name in ('Gorseller','Belgeler'):continue
                if child.name.startswith('.') or (child/'ARSIV.txt').exists():continue
                if not any(p.suffix.lower() in IMAGES|{'.txt','.docx','.pdf'} and p.name!='OKU.txt' for p in child.rglob('*')):continue
                id=page['id']+'/'+slug(child.name)
                blocks=[]
                if (child/'Metin.txt').exists() or (child/'Metin.docx').exists():blocks=self.folders.blocks(str(child.relative_to(ROOT/'icerik')),[])
                self.add(id,child.name,'<div class="prose">'+self.body(blocks)+'</div>',page['id'],str(child.relative_to(ROOT/'icerik')))
                cards.append((id,child.name,None))
            if cards:page['body']+=self.cards(cards)
            info=folder/'OKU.txt'
            if not info.exists():
                info.write_text('Bu klasör: '+page['title']+'\n\nMetinler: bu klasördeki txt dosyaları. Metin içindeki [GÖRSEL: ...] satırları görselin yerini belirler.\nGörseller: Gorseller klasörü. Aynı adlı txt veya docx dosyası görselin künyesidir. Kaynakta künye yoksa dosyası boştur.\nKapak adlı görsel bölüm kartında kullanılır.\nYeni yazı: bu klasöre yeni adlı txt veya docx koyun ya da yeni bir alt klasör açıp içine Metin.txt koyun.\nMetinleri paragraf aralarında boş satır bırakarak yazın. Mevcut txt yerine aynı adlı docx kullanılırsa Word önceliklidir.\nDeğişikliklerden sonra Siteyi Hazirla dosyasını çalıştırın veya Siteyi Izle ile otomatik hazırlamayı açık tutun.\n',encoding='utf-8')

    def finish(self):
        # Menü ve içerik aynı sayfa kayıtlarından hazırlanır.
        self.prepare_game()
        roots=[s['id'] for s in self.config['sections']]
        data={'roots':roots,'pages':self.pages}
        serialized=json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
        (self.output/'data.js').write_text('window.ZZKY_DATA='+serialized+';\n',encoding='utf-8')
        for name in ['index.html','app.js','style.css','finish.css','atelier.js','favicon.svg']:
            shutil.copyfile(ROOT/'site-tasarimi'/name,self.output/name)
        shutil.copytree(ROOT/'site-tasarimi/fonts',self.output/'fonts',dirs_exist_ok=True)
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
