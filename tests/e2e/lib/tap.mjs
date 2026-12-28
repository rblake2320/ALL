/**
 * Click a control in a page whose 3D scene is drawn by the processor.
 *
 * Playwright's own click first waits until the control stands still for two drawn frames. With a software renderer a
 * frame can take seconds while characters load, and the click then gives up although nothing is wrong. This waits for
 * what a player needs (the control is visible, enabled, and nothing lies over its centre) and clicks with a real mouse
 * press. A control that is covered or disabled still fails, after `timeout`.
 */
export async function tap(locator, timeout = 90_000) {
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1, deadline - Date.now());
  const el = locator.first();
  await el.waitFor({ state: 'visible', timeout: left() });
  let why = '';
  do {
    why = await el.evaluate((node) => {
      if (node.matches(':disabled, [aria-disabled="true"]')) return 'it is disabled';
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = node.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && (node === top || node.contains(top)) ? '' : `${top ? `<${top.tagName.toLowerCase()} class="${top.getAttribute('class') ?? ''}">` : 'nothing'} is at its centre`;
    }, undefined, { timeout: left() });
    if (!why) return el.click({ force: true, timeout: left() });
    await new Promise((r) => setTimeout(r, 100));
  } while (Date.now() < deadline);
  throw new Error(`could not click ${locator} in ${timeout} ms: ${why}`);
}
