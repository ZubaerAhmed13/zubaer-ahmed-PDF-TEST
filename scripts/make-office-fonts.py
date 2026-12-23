"""Builds free fonts whose letters are exactly as wide as those of common Office fonts, so lines and pages break in the same places.

Usage: python3 scripts/make-office-fonts.py <folder with the base fonts> <output folder>
Base fonts: Open Sans, DejaVu, Carlito, Liberation, TeX Gyre, EB Garamond, Gelasio, Comic Relief, Selawik (see public/licenses/office-fonts.txt).
Only letter widths and line heights are taken from scripts/office-font-widths.json. The letter shapes come from the free fonts.
"""
import json, os, statistics, sys
from fontTools import ttLib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

base, out = sys.argv[1], sys.argv[2]
data = json.load(open(os.path.join(os.path.dirname(__file__), 'office-font-widths.json')))
R, B, I, Z = 'Regular', 'Bold', 'Italic', 'Bold Italic'
plan = {  # family: {style: (base font, widths from, further widths that share the proportions)}
    'Fit Aptos': {R: ('OpenSans-Regular.ttf', 'Aptos'), B: ('OpenSans-Bold.ttf', 'Aptos-Bold'), I: ('OpenSans-Italic.ttf', 'Aptos-Italic'), Z: ('OpenSans-BoldItalic.ttf', 'Aptos-Bold')},
    'Fit Aptos Display': {R: ('OpenSans-Regular.ttf', 'AptosDisplay'), B: ('OpenSans-Bold.ttf', 'AptosDisplay-Bold')},
    'Fit Verdana': {R: ('DejaVuSans.ttf', 'Verdana'), B: ('DejaVuSans-Bold.ttf', 'Verdana-Bold'), I: ('DejaVuSans-Oblique.ttf', 'Verdana-Italic'), Z: ('DejaVuSans-BoldOblique.ttf', 'Verdana-BoldItalic')},
    'Fit Tahoma': {R: ('DejaVuSansCondensed.ttf', 'Tahoma'), B: ('DejaVuSansCondensed-Bold.ttf', 'Tahoma-Bold')},
    'Fit Segoe': {R: ('Selawik-Regular.ttf', 'SegoeUI'), B: ('Selawik-Bold.ttf', 'SegoeUI-Bold')},
    'Fit Georgia': {R: ('Gelasio-Regular.ttf', 'Georgia'), B: ('Gelasio-Bold.ttf', 'Georgia-Bold'), I: ('Gelasio-Italic.ttf', 'Georgia-Italic'), Z: ('Gelasio-BoldItalic.ttf', None)},
    'Fit Garamond': {R: ('EBGaramond12-Regular.otf', 'Garamond'), B: ('EBGaramond12-Bold.otf', 'Garamond-Bold'), I: ('EBGaramond12-Italic.otf', 'Garamond-Italic')},
    'Fit Antiqua': {R: ('texgyrepagella-regular.otf', 'BookAntiqua'), B: ('texgyrepagella-bold.otf', 'BookAntiqua-Bold'), I: ('texgyrepagella-italic.otf', None), Z: ('texgyrepagella-bolditalic.otf', None)},
    'Fit Palatino': {R: ('texgyrepagella-regular.otf', 'PalatinoLinotype-Roman'), B: ('texgyrepagella-bold.otf', 'PalatinoLinotype-Bold'), I: ('texgyrepagella-italic.otf', 'PalatinoLinotype-Italic'), Z: ('texgyrepagella-bolditalic.otf', None)},
    'Fit Gothic': {R: ('texgyreadventor-regular.otf', 'CenturyGothic'), B: ('texgyreadventor-bold.otf', None), I: ('texgyreadventor-italic.otf', None), Z: ('texgyreadventor-bolditalic.otf', None)},
    'Fit Schoolbook': {R: ('texgyreschola-regular.otf', 'CenturySchoolbook'), B: ('texgyreschola-bold.otf', None), I: ('texgyreschola-italic.otf', None), Z: ('texgyreschola-bolditalic.otf', None)},
    'Fit Bookman': {R: ('texgyrebonum-regular.otf', 'BookmanOldStyle'), B: ('texgyrebonum-bold.otf', None), I: ('texgyrebonum-italic.otf', None), Z: ('texgyrebonum-bolditalic.otf', None)},
    'Fit Comic': {R: ('ComicRelief-Regular.ttf', 'ComicSansMS'), B: ('ComicRelief-Bold.ttf', None)},
    'Fit Trebuchet': {R: ('OpenSans-Regular.ttf', 'TrebuchetMS'), B: ('OpenSans-Bold.ttf', '*TrebuchetMS'), I: ('OpenSans-Italic.ttf', '*TrebuchetMS'), Z: ('OpenSans-BoldItalic.ttf', '*TrebuchetMS')},
    'Fit Candara': {R: ('Carlito-Regular.ttf', 'Candara'), B: ('Carlito-Bold.ttf', '*Candara'), I: ('Carlito-Italic.ttf', '*Candara'), Z: ('Carlito-BoldItalic.ttf', '*Candara')},
    'Fit Corbel': {R: ('Carlito-Regular.ttf', 'Corbel'), B: ('Carlito-Bold.ttf', '*Corbel'), I: ('Carlito-Italic.ttf', '*Corbel'), Z: ('Carlito-BoldItalic.ttf', '*Corbel')},
    'Fit Constantia': {R: ('Gelasio-Regular.ttf', 'Constantia'), B: ('Gelasio-Bold.ttf', '*Constantia'), I: ('Gelasio-Italic.ttf', '*Constantia'), Z: ('Gelasio-BoldItalic.ttf', '*Constantia')},
    'Fit Gill': {R: ('Carlito-Regular.ttf', 'GillSansMT'), B: ('Carlito-Bold.ttf', '*GillSansMT'), I: ('Carlito-Italic.ttf', '*GillSansMT')},
    'Fit Lucida': {R: ('DejaVuSans.ttf', 'LucidaSansUnicode'), B: ('DejaVuSans-Bold.ttf', '*LucidaSansUnicode')},
    'Fit Consolas': {R: ('LiberationMono-Regular.ttf', 'Consolas'), B: ('LiberationMono-Bold.ttf', 'Consolas'), I: ('LiberationMono-Italic.ttf', 'Consolas'), Z: ('LiberationMono-BoldItalic.ttf', 'Consolas')},
}
wanted = lambda c: 0x20 <= c <= 0x52f or 0x1e00 <= c <= 0x1eff or 0x2000 <= c <= 0x22ff or c in (0xfb01, 0xfb02)
measured = lambda name: {ord(k): v for k, v in data[name]['w'].items() if len(k) == 1 and v < .999 or k in ('W', 'M', '@', '—', '…', '%')} if name else {}

for family, styles in plan.items():
    line = data[next(v[1] for v in styles.values() if v[1]).lstrip('*')]['h']
    for style, (file, name) in styles.items():
        source = ttLib.TTFont(os.path.join(base, file)); scale = 2048 / source['head'].unitsPerEm; cmap = {c: g for c, g in source.getBestCmap().items() if wanted(c)}; glyphs = source.getGlyphSet(); widths = source['hmtx'].metrics
        copied = bool(name) and name.startswith('*'); known = measured(name.lstrip('*') if name else None)
        reference = {c: known[c] * 2048 / (widths[g][0] * scale) for c, g in cmap.items() if c in known and widths[g][0]}
        usual = statistics.median(reference.values()) if reference else 1
        if copied:  # Only the regular style was measured: other styles keep the same proportion to it.
            plain = ttLib.TTFont(os.path.join(base, styles[R][0])); table = plain.getBestCmap(); usual = statistics.median(known[c] * plain['head'].unitsPerEm / plain['hmtx'].metrics[table[c]][0] for c in known if c in table and plain['hmtx'].metrics[table[c]][0]); reference = {}
        # Single wrong readings are far away from the rest.
        reference = {c: r for c, r in reference.items() if abs(r / usual - 1) < .4}
        order, table, shapes, metrics = ['.notdef'], {}, {}, {}
        for code, glyph in sorted(cmap.items()):
            fit = reference.get(code, usual) if widths[glyph][0] else 1; target = f'u{code:04x}'; order.append(target); table[code] = target
            record = DecomposingRecordingPen(glyphs); glyphs[glyph].draw(record)
            pen = TTGlyphPen(None); record.replay(TransformPen(Cu2QuPen(pen, 1.0, reverse_direction=file.endswith('.otf')), (scale * fit, 0, 0, scale, 0, 0)))
            shapes[target] = pen.glyph(); metrics[target] = round(widths[glyph][0] * scale * fit)
        pen = TTGlyphPen(None); shapes['.notdef'] = pen.glyph(); metrics['.notdef'] = 1000
        font = FontBuilder(2048, isTTF=True); font.setupGlyphOrder(order); font.setupCharacterMap(table); font.setupGlyf(shapes)
        font.setupHorizontalMetrics({g: (metrics[g], getattr(shapes[g], 'xMin', 0) or 0) for g in order})
        # Office adds the line gap to every line. LibreOffice ignores it, so it becomes part of the letters' height.
        top, low, gap = (round(v * 2048) for v in (line[0] + line[2] * .915, line[1] - line[2] * .085, 0))
        font.setupHorizontalHeader(ascent=top, descent=low, lineGap=gap)
        full = 'DocFlow ' + family; rights = (source['name'].getDebugName(0) or '')
        font.setupNameTable({'copyright': rights, 'familyName': full, 'styleName': style, 'uniqueFontIdentifier': full + ' ' + style, 'fullName': full + ('' if style == R else ' ' + style), 'psName': full.replace(' ', '') + '-' + style.replace(' ', ''), 'version': 'Version 1.0', 'description': 'Changed version of ' + file + ' with other letter widths and line height.', 'licenseDescription': source['name'].getDebugName(13) or ''})
        bold, italic = 'Bold' in style, 'Italic' in style
        font.setupOS2(sTypoAscender=top, sTypoDescender=low, sTypoLineGap=gap, usWinAscent=top, usWinDescent=-low, usWeightClass=700 if bold else 400, fsSelection=(0x20 if bold else 0) | (1 if italic else 0) or 0x40, sxHeight=round(getattr(source['OS/2'], 'sxHeight', 0) * scale), sCapHeight=round(getattr(source['OS/2'], 'sCapHeight', 0) * scale), panose=source['OS/2'].panose, sFamilyClass=source['OS/2'].sFamilyClass)
        font.setupPost(italicAngle=source['post'].italicAngle, isFixedPitch=source['post'].isFixedPitch, underlinePosition=round(source['post'].underlinePosition * scale), underlineThickness=round(source['post'].underlineThickness * scale), keepGlyphNames=False)
        font.font['head'].macStyle = (1 if bold else 0) | (2 if italic else 0)
        target = os.path.join(out, full.replace(' ', '') + '-' + style.replace(' ', '') + '.ttf'); os.makedirs(os.path.dirname(target), exist_ok=True); font.save(target)
        print(f'{full} {style}: {len(order)} letters, {len(reference)} measured, others x{usual:.3f}, {os.path.getsize(target)} bytes')
