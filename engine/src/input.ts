/** What an input is. To add a data source, write one of these in inputs/<name>/ and list it in inputs/index.ts. */
import type { ZodType } from "zod";
import type { Fact, FactType } from "./facts.ts";

export interface Context {
  /** this input's id in the settings, for `source` in every fact */
  id: string;
  now(): number;
  log(text: string): void;
}

export interface Input {
  /**
   * Delivers facts until `stop` is aborted. If the source fails, reject with a message a person can act on: the server shows it and
   * tries again later. Never put a password in it.
   *
   * emit([]) means "still here, nothing new". Call it when a source is quiet, or its data will count as old.
   */
  run(emit: (facts: Fact[]) => void, stop: AbortSignal): Promise<void>;
  /** What it can't see at present, if that depends on where it is. Replaces the `limits` of the module. */
  sees?(): string | undefined;
  /** For inputs that can be told to do something, such as making up trouble in tests. */
  control?(name: string, on: boolean): boolean;
  /** The source's own page about a host, check or conversation. */
  link?(what: { host: string; check?: string } | { a: string; /** missing for everything on the internet */ b?: string }): string | undefined;
}

export interface Found<S> {
  /** what was found, for a person: "Switch 8G at 192.168.1.2" */
  text: string;
  settings: Partial<S>;
}

/** What setup knows about the network, and the only way for `find` to reach it. */
export interface NetworkView {
  router?: string;
  /** `name` only if DNS leads from it back to this address. What a device calls itself could lead anywhere. */
  hosts: { address: string; name?: string }[];
  /** true if something answers there */
  open(address: string, port: number): Promise<boolean>;
  /** Wait for this before sending anything else, so that all of them together stay slow enough. */
  turn(): Promise<void>;
}

export interface Prompt {
  text(question: string, initial?: string): Promise<string>;
  secret(question: string): Promise<string>;
  choose<T>(question: string, choices: { name: string; value: T }[]): Promise<T>;
  yes(question: string, initial?: boolean): Promise<boolean>;
  say(text: string): void;
}

/** What setup can do for a source that reaches another computer. */
export interface Tools {
  /** A key of its own that can only do one thing there: the file, the line for authorized_keys, and a command that puts it in place. */
  key(name: string, line: (publicKey: string) => string, login: string): Promise<{ key: string; line: string; install: string }>;
}

export interface SetupPart<S> {
  /** names such a source often has in DNS, for setup to look up */
  names?: string[];
  find?(network: NetworkView): Promise<Found<S>[]>;
  ask(prompt: Prompt, start: Partial<S>, tools?: Tools): Promise<S>;
  /** Tries the settings for real, and says what it can see or what is wrong. */
  test(settings: S): Promise<{ ok: boolean; text: string }>;
}

/** For inputs that hold a recorded time, and can say what was known at any moment of it. */
export interface Recording {
  title: string;
  /** ms since 1970 */ begin: number; end: number;
  /** all that leads to the state at that moment, in the order to apply it. The same moment gives the same facts. */
  factsAt(t: number, /** between whom all of the last 10 minutes is wanted, and not only their sums */ whole?: (a: string, b: string) => boolean): { now: number; facts: Fact[] }[];
  /** all conversations, with the bytes in each short piece of time */
  flows(): { a: string; b: string; at: number[]; bytes: number[] }[];
  /** every host that ever appears, by its first appearance */
  everyone(): Fact[];
}

export interface InputModule<S = any> {
  type: string;
  title: string;
  provides: FactType[];
  mode: "live" | "recorded";
  /** ms without news after which its data counts as old */
  staleAfter: number;
  settings: ZodType<S>;
  /** what it can't see even when all is well, and what would help. For `doctor`. */
  limits?: { text: string; hint: string };
  /** names of settings that must never be shown */
  secrets: (keyof S & string)[];
  setup: SetupPart<S>;
  create(settings: S, context: Context): Input;
}

export const defineInput = <S>(module: InputModule<S>): InputModule<S> => module;

/** Waits, but ends early when `stop` is aborted. */
export function sleep(ms: number, stop?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (stop?.aborted) return done();
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      stop?.removeEventListener("abort", finish);
      done();
    }
    stop?.addEventListener("abort", finish);
  });
}

/** Runs `read` every `ms` until stopped. The first failure ends it. */
export async function every(ms: number, stop: AbortSignal, read: () => Promise<void>): Promise<void> {
  while (!stop.aborted) {
    const start = performance.now();
    await read();
    await sleep(Math.max(0, ms - (performance.now() - start)), stop);
  }
}
