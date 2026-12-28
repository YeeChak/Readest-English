// An embedded document may still be loading or be on another origin.
const frameBody = (frame: HTMLIFrameElement) => {
  try {
    return (frame.contentDocument ?? frame.contentWindow?.document)?.body;
  } catch {
    return null;
  }
};

const hasDirectText = (element: Element) => {
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (
      (node.nodeType === Node.TEXT_NODE ||
        node.nodeType === Node.CDATA_SECTION_NODE ||
        (node.nodeType === Node.ELEMENT_NODE &&
          (node as Element).localName.toLowerCase() === 'span')) &&
      node.textContent?.trim()
    )
      return true;
  }
  return false;
};

export const walkTextNodes = (root: HTMLElement, rejectTags: string[] = []): HTMLElement[] => {
  const elements: HTMLElement[] = [];
  const skip = new Set(['style', 'link', 'script', ...rejectTags.map((tag) => tag.toLowerCase())]);
  const walk = (parent: Element | ShadowRoot, depth: number) => {
    if (depth > 15) return;
    for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
      // HTML and EPUB XHTML differ in tagName casing. Keep adjacent spans
      // together so each paragraph has just one translation and observer.
      const tag = child.localName.toLowerCase();
      if (skip.has(tag)) continue;
      if (child.shadowRoot) walk(child.shadowRoot, depth + 1);
      if (tag === 'iframe') {
        const body = frameBody(child as HTMLIFrameElement);
        if (body) walk(body, depth + 1);
        continue;
      }
      if (hasDirectText(child)) elements.push(child as HTMLElement);
      else if (child.firstElementChild) walk(child, depth + 1);
    }
  };
  // Visit each shadow tree once, even when the host also has light children.
  if (root.shadowRoot) walk(root.shadowRoot, 1);
  walk(root, 0);
  return elements;
};
