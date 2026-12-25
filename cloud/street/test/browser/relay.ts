/** A line between a browser and the test street that can go wrong the way a phone's does. */
import net from 'node:net';
import type { TestStreet } from '../street';

interface Link {
  page: net.Socket;
  street: net.Socket;
  held: (string | Uint8Array)[];
  cut: boolean;
}
export class Relay {
  private readonly links = new Set<Link>();
  private holding = false;
  private constructor(private readonly server: net.Server) {}
  /** Where the page opens the street through this line. */
  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as net.AddressInfo).port}`;
  }
  static async before(s: TestStreet): Promise<Relay> {
    const server = net.createServer({ noDelay: true });
    const r = new Relay(server);
    server.on('connection', (page) => {
      const street = net.connect({ port: Number(s.url.port), host: '127.0.0.1', noDelay: true });
      const l: Link = { page, street, held: [], cut: false };
      r.links.add(l);
      page.on('data', (d) => (l.cut ? null : r.holding ? l.held.push(d) : street.write(d)));
      street.on('data', (d) => l.cut || page.write(d));
      const end = (): void => {
        if (l.cut) return; // the street is not told
        r.links.delete(l);
        page.destroy();
        street.destroy();
      };
      for (const side of [page, street]) side.on('close', end).on('error', () => {});
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    return r;
  }
  /** What the page sends stays here until `release`, which lets it all go at once. */
  hold(): void {
    this.holding = true;
  }
  release(): void {
    this.holding = false;
    for (const l of this.links) for (const d of l.held.splice(0)) l.street.write(d);
  }
  /** What a change of network does: the page's side ends at once, and the street hears nothing about it, not even an end. */
  changeNetwork(): void {
    for (const l of this.links) {
      l.cut = true;
      l.page.resetAndDestroy();
    }
  }
  close(): void {
    for (const l of this.links) {
      l.page.destroy();
      l.street.destroy();
    }
    this.server.close();
  }
}
