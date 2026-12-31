import type { HostKind } from "./facts.ts";

/** A first guess from the maker's name. Anything an input knows is better. */
const GUESSES: [RegExp, HostKind][] = [
  [/epson|brother|canon|lexmark|kyocera|xerox|ricoh/i, "printer"],
  [/roku|sonos|bose|vizio|nintendo|sony interactive|nvidia shield|denon|tcl /i, "media"],
  [/tp-link|kasa|tuya|espressif|philips lighting|signify|nest|ring |ecobee|wyze|shelly|ikea|govee|gaoshengda/i, "home"],
  [/netgear|ubiquiti|aruba|procurve|cisco|juniper|mikrotik|ruckus|zyxel|d-link|linksys|hewlett.packard enterprise/i, "network"],
  [/synology|qnap|western digital|buffalo/i, "storage"],
  [/hikvision|dahua|axis comm|reolink|amcrest|arlo/i, "camera"],
  [/raspberry|super ?micro|pc partner/i, "server"],
  [/giga-?byte|asus|micro-star|dell|lenovo|intel|hewlett|framework|acer|msi/i, "computer"],
];
export const guessKind = (maker: string): HostKind | undefined => GUESSES.find(([r]) => r.test(maker))?.[1];
