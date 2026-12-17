export function copyText(text: string | Promise<string>): Promise<void> {
  // Safari requires clipboard.write during the click, even when reading a file
  // is asynchronous. ClipboardItem can wait for the text without losing it.
  if (typeof text !== "string") {
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      const data = text.then(value => new Blob([value], { type: "text/plain" }));
      // Permission can be refused before the browser consumes the data promise.
      void data.catch(() => {});
      return navigator.clipboard.write([new ClipboardItem({ "text/plain": data })]);
    }
    return text.then(copyText);
  }
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const activeElement = document.activeElement;
  let ta: HTMLTextAreaElement | null = null;
  try {
    ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    // `execCommand` answers whether the copy happened: a page that is not a
    // secure context has no `navigator.clipboard`, and the browser can still
    // refuse here (Chrome once the click's user activation is over 5 s old).
    // Ignoring the answer let a caller's "Copied" claim a copy that never happened.
    return document.execCommand("copy") ? Promise.resolve() : Promise.reject(new Error("Copy was refused"));
  } catch (error) {
    return Promise.reject(error);
  } finally {
    ta?.remove();
    if (activeElement?.isConnected && activeElement instanceof HTMLElement) {
      activeElement.focus({ preventScroll: true });
    }
  }
}
