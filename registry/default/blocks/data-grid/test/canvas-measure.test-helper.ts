/** Stubs the 2d canvas that jsdom lacks: every character measures `charWidth` px. Returns the function that restores the canvas. */
export function stubCanvasMeasure(charWidth = 7): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const stub = (contextId: string) => (contextId === "2d" ? { set font(_value: string) {}, measureText: (text: string) => ({ width: text.length * charWidth }) } : null);
  // a partial 2d context: the measuring code reads only `font` and `measureText`
  HTMLCanvasElement.prototype.getContext = stub as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}
