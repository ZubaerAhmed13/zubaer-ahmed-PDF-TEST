import { PDFDict, PDFDocument, PDFDropdown, PDFName, PDFNumber, PDFOperator, PDFOptionList, PDFTextField, TextAlignment, adjustDimsForRotation, componentsToColor, reduceRotation, rotateInPlace, setFillingColor, setStrokingColor, type PDFField, type PDFFont, type PDFWidgetAnnotation } from 'pdf-lib';
import { TextWriter, standardCanWrite, type TextLine } from './allText';
import { pdfChoiceOptions } from './formChoices';
import { defaultStyle } from './formChoiceAppearance';

const name = (value: string): PDFName => PDFName.of(value), op = (command: string, ...args: number[]): PDFOperator => PDFOperator.of(command as never, args.map(value => PDFNumber.of(+value.toFixed(4))) as never);
type TextLike = PDFTextField | PDFDropdown | PDFOptionList;
const isTextLike = (field: PDFField): field is TextLike => field instanceof PDFTextField || field instanceof PDFDropdown || field instanceof PDFOptionList;
const labels = (field: PDFDropdown | PDFOptionList): string[] => { const choices = pdfChoiceOptions(field); return field.getSelected().map(value => choices.find(choice => choice.value === value)?.label ?? value); };
/** What a field shows. */
const shown = (field: TextLike): string => field instanceof PDFTextField ? (field.isPassword() ? '' : field.getText() ?? '') : field instanceof PDFDropdown ? labels(field).join(', ') : pdfChoiceOptions(field).map(choice => choice.label).join('\n');

/** Draws the fields whose text the standard PDF font cannot write, and marks them as done. Everything else stays with pdf-lib. */
export async function writeFieldTexts(doc: PDFDocument, fields: readonly PDFField[], font: PDFFont): Promise<void> {
  const wanted = fields.filter((field): field is TextLike => isTextLike(field) && field.needsAppearancesUpdate() && !standardCanWrite(font, shown(field))); if (!wanted.length) return;
  const writer = await TextWriter.create(doc, wanted.map(shown));
  for (const field of wanted) { for (const widget of field.acroField.getWidgets()) draw(doc, field, widget, writer); (field as unknown as { markAsClean(): void }).markAsClean(); }
}

function draw(doc: PDFDocument, field: TextLike, widget: PDFWidgetAnnotation, writer: TextWriter): void {
  const { context } = doc, rectangle = widget.getRectangle(), look = widget.getAppearanceCharacteristics(), border = widget.getBorderStyle()?.getWidth() ?? (look?.getBorderColor() ? 1 : 0), rotation = reduceRotation(look?.getRotation()), { width, height } = adjustDimsForRotation(rectangle, rotation);
  const local = defaultStyle(widget), inherited = defaultStyle(field.acroField), form = doc.getForm().acroForm.dict.lookup(name('DA')), general = form ? defaultStyle({ getDefaultAppearance: () => (form as { decodeText?(): string }).decodeText?.() }) : {};
  const chosen = local.fontSize ?? inherited.fontSize ?? general.fontSize ?? 0, colour = local.color ?? inherited.color ?? general.color, back = componentsToColor(look?.getBackgroundColor()), edge = componentsToColor(look?.getBorderColor());
  const inset = border + 2, box = { width: Math.max(1, width - inset * 2), height: Math.max(1, height - Math.max(border, 1) * 2) }, list: PDFOperator[] = [op('q'), ...rotateInPlace({ ...rectangle, rotation })];
  if (back) list.push(op('q'), setFillingColor(back), op('re', 0, 0, width, height), op('f'), op('Q'));
  if (edge && border) list.push(op('q'), setStrokingColor(edge), op('w', border), op('re', border / 2, border / 2, width - border, height - border), op('S'), op('Q'));
  // Letters with signs above and below need more room than Latin ones.
  const spacing = 1.32, text = shown(field), content: PDFOperator[] = [], several = field instanceof PDFOptionList || field instanceof PDFTextField && field.isMultiline();
  const write = (line: TextLine, x: number, y: number, size: number): void => { content.push(...writer.operators(line, x, y, size)); };
  const side = field instanceof PDFTextField ? field.getAlignment() : TextAlignment.Left, start = (line: TextLine, size: number): number => inset + (side === TextAlignment.Center ? (box.width - line.width * size) / 2 : side === TextAlignment.Right ? box.width - line.width * size : 0);
  const cells = field instanceof PDFTextField && field.isCombed() && !field.isMultiline() ? field.getMaxLength() ?? 0 : 0;
  if (cells) {
    const letters = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(item => item.segment) : [...text], cell = width / cells, lines = letters.slice(0, cells).map(letter => writer.line(letter)), size = Math.min(chosen || 12, height / spacing, ...lines.map(line => line.width ? cell / line.width : 12));
    lines.forEach((line, i) => write(line, cell * i + (cell - line.width * size) / 2, height / 2 - size * .34, size));
  } else if (field instanceof PDFOptionList) {
    const choices = pdfChoiceOptions(field), selected = new Set(field.getSelected()), ordered = field.isSorted() ? [...choices].sort((a, b) => a.label < b.label ? -1 : a.label > b.label ? 1 : 0) : choices, lines = ordered.map(choice => writer.line(choice.label)), widest = Math.max(.01, ...lines.map(line => line.width)), size = Math.max(4, Math.min(chosen || 12, box.height / (lines.length * spacing), box.width / widest));
    lines.forEach((line, i) => { const top = height - border - 1 - i * size * spacing; if (selected.has(ordered[i]!.value)) content.push(op('q'), op('rg', 153 / 255, 193 / 255, 218 / 255), op('re', border, top - size * spacing, width - border * 2, size * spacing), op('f'), op('Q')); write(line, inset, top - size, size); });
  } else if (several) {
    // Some programs store the height of the empty box as text size. All of the text should be visible, so it shrinks when needed.
    let size = chosen && chosen <= 24 ? chosen : 12, lines = writer.wrap(text, box.width / size); while (size > 4 && lines.length * size * spacing > box.height) { size -= .5; lines = writer.wrap(text, box.width / size); }
    lines.forEach((line, i) => write(line, start(line, size), height - border - 1 - size - i * size * spacing, size));
  } else {
    const line = writer.line(text), size = Math.max(4, Math.min(chosen || 24, height / 1.2, chosen ? Infinity : box.height / spacing, line.width ? box.width / line.width : 12)); write(line, start(line, size), height / 2 - size * .34, size);
  }
  list.push(PDFOperator.of('BMC' as never, [name('Tx')] as never), op('q'), op('re', border, border, Math.max(0, width - border * 2), Math.max(0, height - border * 2)), op('W'), op('n'), ...(colour ? [setFillingColor(colour)] : [op('g', 0)]), ...content, op('Q'), op('EMC'), op('Q'));
  const resources = context.obj({}) as PDFDict; writer.addFonts(resources);
  const stream = context.formXObject(list, { BBox: context.obj([0, 0, rectangle.width, rectangle.height]), Matrix: context.obj([1, 0, 0, 1, 0, 0]), Resources: resources });
  widget.setNormalAppearance(context.register(stream));
}
