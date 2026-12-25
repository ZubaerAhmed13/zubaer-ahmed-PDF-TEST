import { displaySize, toPdf, type PageFrame } from './editModel';

/** Where the lower left corner of a box goes so that the box is centred on a point of the page as it is seen, turned by an angle around its middle. */
export function placeCentred(frame: PageFrame, middle: { x: number; y: number }, box: { width: number; height: number }, angle: number): { x: number; y: number; rotation: number } {
  const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn), dx = -box.width / 2, dy = -box.height / 2;
  const [x, y] = toPdf(frame, middle.x + cos * dx - sin * dy, middle.y - (sin * dx + cos * dy));
  return { x, y, rotation: angle + frame.rotation };
}
/** How much a turned box has to shrink to stay inside the visible page. */
export function fitTurned(frame: PageFrame, box: { width: number; height: number }, angle: number, share = .94): number {
  const view = displaySize(frame), turn = angle * Math.PI / 180, cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn));
  return Math.min(1, view.width * share / (cos * box.width + sin * box.height), view.height * share / (sin * box.width + cos * box.height));
}
