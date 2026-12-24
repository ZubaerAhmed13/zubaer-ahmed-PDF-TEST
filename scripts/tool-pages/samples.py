"""Makes the invented documents that are shown in the pictures and recordings of the tool pages.
python3 scripts/tool-pages/samples.py <folder>   (needs reportlab, python-docx, openpyxl, python-pptx, Pillow and PyMuPDF)"""
import io, os, random, sys
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
from PIL import Image, ImageDraw, ImageFont, ImageFilter
out = sys.argv[1]; os.makedirs(out, exist_ok=True); p = lambda name: os.path.join(out, name)
W, H = A4; ink, green, soft, grey = map(HexColor, ('#1d2b29', '#1f6f5c', '#e6f1ed', '#5f6b69'))
body = ParagraphStyle('b', fontName='Helvetica', fontSize=11.5, leading=17.5, textColor=ink)
def text(c, s, y, x=64, w=W-128, style=body):
    q = Paragraph(s, style); _, h = q.wrap(w, 900); q.drawOn(c, x, y-h); return y-h-12
def head(c, title, sub):
    c.setFillColor(green); c.rect(0, H-14, W, 14, 0, 1); c.setFillColor(green); c.setFont('Helvetica-Bold', 11); c.drawString(64, H-58, 'LINDENHOF GARDENS')
    c.setFillColor(ink); c.setFont('Helvetica-Bold', 25); c.drawString(64, H-104, title); c.setFillColor(grey); c.setFont('Helvetica', 11.5); c.drawString(64, H-125, sub)
def foot(c, n): c.setFillColor(grey); c.setFont('Helvetica', 9); c.drawString(64, 40, 'Lindenhof Gardens, Example Street 12, 12345 Sampletown'); 
def garden(c, x, y, w, h, seed):
    r = random.Random(seed); c.saveState(); q = c.beginPath(); q.roundRect(x, y, w, h, 10); c.clipPath(q, 0, 0)
    c.setFillColor(HexColor('#cfe6ee')); c.rect(x, y, w, h, 0, 1); c.setFillColor(HexColor('#f6d98b')); c.circle(x+w*.8, y+h*.76, h*.11, 0, 1)
    for col, base, amp in (('#a9cdb8', .55, .16), ('#78ae92', .4, .12), ('#3f8a6f', .24, .1)):
        c.setFillColor(HexColor(col)); q = c.beginPath(); q.moveTo(x, y); q.lineTo(x, y+h*base); a, b = r.random(), r.random()
        q.curveTo(x+w*.3, y+h*(base+amp*a*2), x+w*.6, y+h*(base-amp*b), x+w, y+h*(base+amp*.5)); q.lineTo(x+w, y); q.close(); c.drawPath(q, 0, 1)
    for i in range(7):
        tx, ty = x+w*(.06+i*.14+r.random()*.05), y+h*(.08+r.random()*.14); c.setFillColor(HexColor('#4b3a2b')); c.rect(tx-1.5, ty, 3, h*.12, 0, 1); c.setFillColor(HexColor(r.choice(('#1f6f5c', '#2f7d5a', '#c96f4a')))); c.circle(tx, ty+h*.17, h*.075, 0, 1)
    c.restoreState()
def table(c, y, rows, widths, x=64):
    for i, row in enumerate(rows):
        c.setFillColor(green if i == 0 else (soft if i % 2 == 0 else HexColor('#ffffff'))); c.rect(x, y-24, sum(widths), 24, 0, 1); cx = x
        for j, (v, w) in enumerate(zip(row, widths)):
            c.setFillColor(HexColor('#ffffff') if i == 0 else ink); c.setFont('Helvetica-Bold' if i == 0 or i == len(rows)-1 else 'Helvetica', 10.5)
            c.drawString(cx+9, y-16, v) if j == 0 else c.drawRightString(cx+w-9, y-16, v); cx += w
        y -= 24
    return y-20
def offer(name, change=False, pages=6):
    c = canvas.Canvas(p(name), pagesize=A4); c.setTitle('Offer: a garden for every season'); c.setAuthor('Lindenhof Gardens'); c.setCreator('Sample document')
    head(c, 'A garden for every season', 'Offer 2027-014 for the Meadow Lane school'); garden(c, 64, H-360, W-128, 210, 3); y = H-388
    y = text(c, 'Thank you for showing us the school yard. We propose a garden that children can plant, water and harvest themselves. The work takes %s and can start in March.' % ('eight weeks' if change else 'six weeks'), y)
    y = text(c, 'The plan has three parts: raised beds next to the main entrance, a quiet corner with benches under the old lime tree, and %s along the south wall.' % ('a row of apple and pear trees' if change else 'a row of apple trees'), y)
    y = text(c, 'All prices include plants, soil, tools and two visits in the first year. Please send us your answer by %s.' % ('28 February' if change else '15 February'), y); foot(c, 1); c.showPage()
    head(c, 'Costs', 'All prices in euros'); y = table(c, H-160, [('Work', 'Hours', 'Price', 'Total'), ('Raised beds, larch wood', '42', '55.00', '2,310.00'), ('Quiet corner with benches', '26', '55.00', '1,430.00'), ('Fruit trees and wires', '18', '60.00' if change else '55.00', '1,080.00' if change else '990.00'), ('Plants and soil', '', '', '1,865.00'), ('Total', '', '', '6,685.00' if change else '6,595.00')], (230, 70, 80, 87))
    y = text(c, 'The price is fixed. We send one invoice after the beds are finished and a second one when the whole garden is ready.', y); foot(c, 2); c.showPage()
    parts = [('Raised beds', 'Six beds of larch wood, 45 centimetres high, so that small children can reach the middle from both sides.', 5), ('Quiet corner', 'Two round benches under the lime tree. The ground stays open, so that rain can reach the roots.', 8), ('Fruit trees', 'Low trees on wires save space and are easy to harvest without a ladder.', 11), ('Care in the first year', 'We visit in June and in October, cut the trees and show the garden group what to do next.', 14)]
    for i, (t, s, seed) in enumerate(parts[:pages-2]): head(c, t, 'Part %d of the plan' % (i+1)); garden(c, 64, H-420, W-128, 270, seed); text(c, s, H-446); foot(c, i+3); c.showPage()
    c.save()
offer('Garden offer.pdf'); offer('Garden offer new.pdf', True); offer('Plans.pdf', pages=4)
def contract(name):
    c = canvas.Canvas(p(name), pagesize=A4); c.setTitle('Agreement'); head(c, 'Agreement', 'Between Lindenhof Gardens and the Meadow Lane school'); y = H-160
    for s in ('Lindenhof Gardens builds the garden described in offer 2027-014. The work starts on 1 March and ends on 12 April.', 'Contact at the school: Maria Sample, telephone +49 30 5550 0142, email maria.sample@example.org.', 'Payments go to the account DE89 3704 0044 0532 0130 00. The first half is due when the raised beds are finished.', 'Maria Sample may call at any time with questions. Changes to this agreement are made in writing.', 'Both sides keep one signed copy.'): y = text(c, s, y)
    c.setStrokeColor(grey); y = 300
    for x, l in ((64, 'Place and date'), (320, 'Signature')): c.line(x, y, x+210, y); c.setFillColor(grey); c.setFont('Helvetica', 10); c.drawString(x, y-15, l)
    foot(c, 1); c.showPage(); c.save()
contract('Agreement.pdf')
def form(name, fields=False):
    c = canvas.Canvas(p(name), pagesize=A4); c.setTitle('Registration'); head(c, 'Join the garden group', 'Please fill in this form and bring it to the office'); c.setStrokeColor(grey)
    c.setFont('Helvetica', 12); y = H-185
    for l in ('Name', 'Street', 'Town', 'Email', 'Telephone'): c.setFillColor(ink); c.drawString(64, y, l+':'); c.line(160, y-3, 480, y-3); fields and c.acroForm.textfield(name=l, tooltip=l, x=160, y=y-5, width=320, height=20, borderWidth=0, fillColor=soft, fontSize=11); y -= 40
    y -= 6; c.drawString(64, y, 'I would like to help with'); y -= 30
    for l in ('Planting', 'Watering', 'Harvest', 'Building'): c.rect(64, y-2, 12, 12); fields and c.acroForm.checkbox(name=l, tooltip=l, x=64, y=y-2, size=12, borderWidth=1, fillColor=soft); c.drawString(86, y, l); y -= 27
    y -= 40; c.line(64, y, 240, y); c.line(300, y, 520, y); c.setFont('Helvetica', 10); c.drawString(64, y-14, 'Date'); c.drawString(300, y-14, 'Signature'); foot(c, 1); c.showPage(); c.save()
form('Registration.pdf'); form('Registration form.pdf', True)
# A scan: the page as a slightly turned grey picture.
import pymupdf as fitz
def raster(name, page=0, dpi=170):
    q = fitz.open(p(name))[page].get_pixmap(dpi=dpi); return Image.frombytes('RGB', (q.width, q.height), q.samples)
def scan(names):
    r = random.Random(4); pics = []
    for name, page in names:
        im = raster(name, page).convert('L').rotate(r.choice((-.9, .8)), expand=False, fillcolor=250, resample=Image.BICUBIC); noise = Image.effect_noise(im.size, 14); im = Image.blend(im, noise, .07).filter(ImageFilter.GaussianBlur(.5)); pics.append(im)
    pics[0].save(p('Scanned letter.pdf'), save_all=True, append_images=pics[1:], resolution=170)
scan([('Agreement.pdf', 0), ('Garden offer.pdf', 1)])
# Photographed receipts on a wooden table, and a big PDF with photos.
def wood(w, h, seed):
    im = Image.new('RGB', (w, h), '#9a7350'); d = ImageDraw.Draw(im); r = random.Random(seed)
    for y in range(0, h, 3): t = r.randint(-9, 9); d.rectangle((0, y, w, y+3), fill=(150+t, 111+t, 77+t))
    for x in range(0, w, w//4): d.rectangle((x, 0, x+4, h), fill=(110, 80, 54))
    return im.filter(ImageFilter.GaussianBlur(1.4))
def receipt(name, title, lines, angle, seed):
    f = lambda s, b=False: ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSans-%s.ttf' % ('Bold' if b else 'Regular'), s)
    pw, ph = 760, 1080; paper = Image.new('RGBA', (pw, ph), '#fbfaf5'); d = ImageDraw.Draw(paper); d.text((60, 60), title, font=f(48, True), fill='#222'); d.text((60, 128), 'Example Street 4, Sampletown', font=f(27), fill='#555'); y = 230
    for l, v in lines: d.text((60, y), l, font=f(32, l == 'Total'), fill='#222'); d.text((pw-60, y), v, font=f(32, l == 'Total'), fill='#222', anchor='ra'); y += 62
    d.line((60, y+6, pw-60, y+6), fill='#888', width=3); d.text((60, y+40), 'Thank you!', font=f(29), fill='#555')
    im = wood(1200, 1600, seed); turned = paper.rotate(angle, expand=True, resample=Image.BICUBIC); at = ((1200-turned.width)//2, (1600-turned.height)//2); shade = Image.new('L', turned.size, 0); shade.paste(110, mask=turned.split()[3]); im.paste('#2b2018', (at[0]+16, at[1]+20), shade.filter(ImageFilter.GaussianBlur(14))); im.paste(turned, at, turned); im.save(p(name), quality=92)
receipt('Receipt 1.jpg', 'Garden market', [('Apple tree', '34.90'), ('Soil, 3 bags', '20.70'), ('Gloves', '7.95'), ('Total', '63.55')], 4, 1)
receipt('Receipt 2.jpg', 'Wood and more', [('Larch boards', '182.00'), ('Screws', '14.50'), ('Delivery', '25.00'), ('Total', '221.50')], -3, 2)
receipt('Receipt 3.jpg', 'Station cafe', [('Coffee', '3.40'), ('Sandwich', '5.80'), ('Total', '9.20')], 2, 3)
c = canvas.Canvas(p('Photo report.pdf'), pagesize=A4)
for i in range(4):
    im = raster('Garden offer.pdf', i % 6 if i else 0, 300).crop((250, 480, 2230, 1500)).resize((3000, 1545), Image.BICUBIC); im = Image.blend(im, Image.effect_noise(im.size, 60).convert('RGB'), .12); im.save(p('t.jpg'), quality=96); head(c, 'Photo report', 'Week %d' % (i+1)); c.drawImage(p('t.jpg'), 64, H-400, W-128, 240); text(c, 'Pictures from the building site.', H-430); foot(c, i+1); c.showPage()
c.save(); os.remove(p('t.jpg'))
# Office files.
import docx, openpyxl, pptx; from docx.shared import Pt, RGBColor; from openpyxl.styles import Font, PatternFill; from pptx.util import Inches, Pt as PPt; from pptx.dml.color import RGBColor as PC
raster('Garden offer.pdf', 0, 150).crop((130, 320, 1110, 760)).save(p('g.png'))
d = docx.Document(); d.styles['Normal'].font.name = 'Calibri'; d.styles['Normal'].font.size = Pt(11.5); h = d.add_heading('A garden for every season', 0); d.add_paragraph('Offer 2027-014 for the Meadow Lane school'); d.add_picture(p('g.png'), width=docx.shared.Inches(6)); d.add_paragraph('Thank you for showing us the school yard. We propose a garden that children can plant, water and harvest themselves. The work takes six weeks and can start in March.'); d.add_heading('What we plan', 1)
for s in ('Raised beds next to the main entrance', 'A quiet corner with benches under the old lime tree', 'A row of apple trees along the south wall'): d.add_paragraph(s, style='List Bullet')
d.add_heading('Costs', 1); t = d.add_table(rows=1, cols=3); t.style = 'Light Grid Accent 3'
for cell, v in zip(t.rows[0].cells, ('Work', 'Hours', 'Total')): cell.text = v
for row in (('Raised beds', '42', '2,310.00'), ('Quiet corner', '26', '1,430.00'), ('Fruit trees', '18', '990.00')):
    for cell, v in zip(t.add_row().cells, row): cell.text = v
d.save(p('Garden offer.docx'))
b = openpyxl.Workbook(); s = b.active; s.title = 'Costs'; s.append(['Work', 'Hours', 'Price', 'Total'])
for i, row in enumerate((('Raised beds, larch wood', 42, 55), ('Quiet corner with benches', 26, 55), ('Fruit trees and wires', 18, 55), ('Paths', 12, 48), ('Cleaning up', 6, 42)), 2): s.append([*row, f'=B{i}*C{i}'])
s.append(['Total', None, None, '=SUM(D2:D6)']); s.column_dimensions['A'].width = 34
for cell in s[1]: cell.font = Font(bold=True, color='FFFFFF'); cell.fill = PatternFill('solid', start_color='1F6F5C')
for r in range(2, 8): s.cell(r, 3).number_format = s.cell(r, 4).number_format = '#,##0.00'
s['A7'].font = s['D7'].font = Font(bold=True); b.save(p('Costs.xlsx'))
q = pptx.Presentation(); q.slide_width, q.slide_height = Inches(13.333), Inches(7.5)
for t, l in (('A garden for every season', 'Idea for the Meadow Lane school'), ('Three parts', 'Raised beds, a quiet corner and fruit trees'), ('Six weeks', 'We start in March and finish in April')):
    sl = q.slides.add_slide(q.slide_layouts[6]); sl.background.fill.solid(); sl.background.fill.fore_color.rgb = PC(0xe6, 0xf1, 0xed); sl.shapes.add_picture(p('g.png'), Inches(6.9), Inches(1.4), Inches(5.7))
    for v, y, z, bold in ((t, 1.6, 40, True), (l, 3.6, 22, False)): tb = sl.shapes.add_textbox(Inches(.8), Inches(y), Inches(5.6), Inches(1.6)); tb.text_frame.word_wrap = True; tb.text_frame.text = v; f = tb.text_frame.paragraphs[0].runs[0].font; f.size = PPt(z); f.bold = bold; f.color.rgb = PC(0x1d, 0x2b, 0x29)
q.save(p('Garden talk.pptx')); os.remove(p('g.png'))
# A PDF with a password, and a damaged one.
x = fitz.open(p('Garden offer.pdf')); x.save(p('Protected offer.pdf'), encryption=fitz.PDF_ENCRYPT_AES_256, user_pw='garden2027', owner_pw='garden2027'); raw = open(p('Garden offer.pdf'), 'rb').read(); open(p('Damaged offer.pdf'), 'wb').write(raw[:raw.rfind(b'xref')])
try:
    import pillow_heif; pillow_heif.register_heif_opener()
    for i in (1, 2, 3): Image.open(p(f'Receipt {i}.jpg')).save(p(f'IMG_10{i}2.heic'), quality=80)
except ImportError: print('No HEIC pictures: pillow_heif is missing.')
