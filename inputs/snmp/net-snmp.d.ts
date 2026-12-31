declare module "net-snmp" {
  export interface Varbind { oid: string; type: number; value: any }
  export interface Session {
    subtree(oid: string, max: number, feed: (v: Varbind[]) => void, done: (e?: Error) => void): void;
    getBulk(oids: string[], once: number, many: number, done: (e: Error | null, v: Varbind[][]) => void): void;
    get(oids: string[], done: (e: Error | null, v: Varbind[]) => void): void;
    close(): void;
    on(event: "error", callback: (e: Error) => void): void;
  }
  export const Version2c: number;
  export function createSession(host: string, community: string, options: object): Session;
  export function isVarbindError(v: Varbind): boolean;
  const all: { Version2c: number; createSession: typeof createSession; isVarbindError: typeof isVarbindError };
  export default all;
}
