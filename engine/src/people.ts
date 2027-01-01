/** What people who look at the same network tell each other. The server only passes it on. */
import { z } from "zod";

export const MOST_PEOPLE = 16, NAME = 20;
const n = z.number().finite().min(-2000).max(2000), place = z.tuple([n, n, n]), id = z.string().max(200);
export const me = z.strictObject({
  /** what one looks at: "" for the live network, else a fingerprint of the capture. Only people in the same room see each other's place. */
  room: z.string().max(60),
  name: z.string().max(80),
  state: z.enum(["here", "away"]),
  at: place, yaw: n, pitch: n,
  /** looks at the side behind the gate. One can be a little before it for that. */
  far: z.boolean(),
  /** the host or tunnel that is open */
  sel: id.optional(),
  /** a host in one's hands */
  carry: z.strictObject({ host: id, at: place }).optional(),
  /** "look here". A new number is a new one. */
  point: z.strictObject({ at: place, n: z.number().int().nonnegative() }).optional(),
  /** in a recording, the moment. The highest number counts for everybody in the room. */
  clock: z.strictObject({ t: z.number().finite(), playing: z.boolean(), speed: z.number().positive().max(1000), n: z.number().int().nonnegative() }).optional(),
  /** a fingerprint of where hosts stand in the recording */
  layout: z.string().max(60).optional(),
});
export type Me = z.infer<typeof me>;
/** `age` is how old it is, in ms. Those in another room only give their name. */
export type Person = { id: number; age: number } & (Me | { elsewhere: "live" | "recording" | "bluetooth"; name: string });
/** `gone` have left. `you` comes first, with everybody. */
export interface People { type: "people"; you?: number; people: Person[]; gone: number[]; full?: true }
